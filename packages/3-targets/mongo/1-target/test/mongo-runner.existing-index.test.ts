import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import type { MongoContract } from '@internal/mongo-contract';
import {
  type AnyMongoDdlCommand,
  type AnyMongoMigrationOperation,
  CreateIndexCommand,
  DropIndexCommand,
  ListCollectionsCommand,
  MongoFieldFilter,
} from '@internal/mongo-query-ast/control';
import {
  MongoSchemaCollection,
  MongoSchemaIndex,
  type MongoSchemaIndexOptions,
  MongoSchemaIR,
} from '@internal/mongo-schema-ir';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import { structuredError } from '@internal/utils/structured-error';
import { APP_UPGRADE_GUIDES_URL } from '@internal/utils/upgrade-guides';
import { MongoNetworkError, MongoServerError } from 'mongodb';
import { describe, expect, it } from 'vitest';
import {
  createIndex,
  dataTransform,
  dropCollection,
  dropIndex,
  renameCollection,
} from '../src/core/migrations/migration-factories';
import { otherNameSteps } from '../src/core/migrations/mongo-index-steps';
import { adviceOfSteps, IF_UNCHECKED_MAY_REPEAT } from '../src/core/mongo-target-errors';
import {
  ALL_POLICY,
  execute,
  executeFromMigrationDirectory,
  failureFields,
  type Harness,
  makeContract,
  makeHarness,
  makePlan,
  makeRunPlan,
  NO_SIGNATURE,
  ofSpace,
  synthEdges,
} from './mongo-runner-harness';

type MongoSchemaIndexSettings = Pick<
  MongoSchemaIndexOptions,
  'unique' | 'partialFilterExpression' | 'collation'
>;

const nameIs = (name: string) => MongoFieldFilter.eq('name', name);
const createEmailIndex = createIndex('users', [{ field: 'email', direction: 1 }]);
const mongoError = (code: number, codeName: string, errmsg = codeName) =>
  new MongoServerError({ ok: 0, code, codeName, errmsg });
const unsignedExtension = ofSpace('audit', NO_SIGNATURE);

function usersIndexedBy(
  state: Pick<MongoSchemaIndexOptions, 'building' | 'missingOnShards'>,
): MongoSchemaIR {
  const email = new MongoSchemaIndex({
    name: 'email_1',
    keys: [{ field: 'email', direction: 1 }],
    ...state,
  });
  return new MongoSchemaIR([new MongoSchemaCollection({ name: 'users', indexes: [email] })], {
    fromDatabase: true,
  });
}

describe('MongoMigrationRunner, a createIndex whose after-check already holds', () => {
  function harnessWithIndex(options?: Parameters<typeof makeHarness>[0]) {
    const harness = makeHarness(options);
    harness.inspectionExecutor.indexes = [{ name: 'email_1', key: { email: 1 } }];
    return harness;
  }

  it('sends only the createIndex step again, and counts the operation as run before', async () => {
    const harness = harnessWithIndex();
    const [dropStep] = dropIndex('users', [{ field: 'name', direction: 1 }]).execute;
    if (dropStep === undefined) throw new Error('dropIndex has no step');

    const result = await execute(harness, [
      { ...createEmailIndex, execute: [dropStep, ...createEmailIndex.execute] },
    ]);

    expect({
      ddl: harness.ddlCalls,
      executed: result.assertOk().operationsExecuted,
    }).toEqual({ ddl: ['ddl:createIndex:users'], executed: 0 });
  });

  it('sends the step of a listed index again whatever the after-checks read', async () => {
    const [indexListed] = createEmailIndex.postcheck;
    if (indexListed === undefined) throw new Error('createIndex has no postcheck');

    for (const postcheck of [
      { ...indexListed, source: new ListCollectionsCommand(), filter: nameIs('users') },
      { ...indexListed, filter: nameIs('old'), expect: 'notExists' as const },
    ]) {
      const harness = harnessWithIndex();
      harness.inspectionExecutor.collections = [{ name: 'users' }];

      const result = await execute(harness, [{ ...createEmailIndex, postcheck: [postcheck] }]);

      expect({
        ddl: harness.ddlCalls,
        executed: result.assertOk().operationsExecuted,
      }).toEqual({ ddl: ['ddl:createIndex:users'], executed: 0 });
    }
  });

  it('sends no step again for an index that is not listed', async () => {
    const harness = makeHarness();
    harness.inspectionExecutor.collections = [{ name: 'users' }];
    const [indexListed] = createEmailIndex.postcheck;
    if (indexListed === undefined) throw new Error('createIndex has no postcheck');
    const collectionListed = {
      ...indexListed,
      source: new ListCollectionsCommand(),
      filter: nameIs('users'),
    };

    (await execute(harness, [{ ...createEmailIndex, postcheck: [collectionListed] }])).assertOk();

    expect(harness.ddlCalls).toEqual([]);
  });

  describe('an operation of several steps', () => {
    const createNameIndex = createIndex('users', [{ field: 'name', direction: 1 }]);
    const dropNameIndex = dropIndex('users', [{ field: 'name', direction: 1 }]);
    const createsTwoDropsOne = {
      ...createEmailIndex,
      precheck: [],
      execute: [...createNameIndex.execute, ...createEmailIndex.execute, ...dropNameIndex.execute],
      postcheck: [...createEmailIndex.postcheck, ...dropNameIndex.postcheck],
    };
    const emailIndex = { name: 'email_1', key: { email: 1 } };
    const nameIndex = { name: 'name_1', key: { name: 1 } };

    /** A harness whose list of indexes follows the commands, and the commands sent. `lists` are what it answers first. */
    function harnessWithList(...lists: readonly (readonly Record<string, unknown>[])[]) {
      const harness = makeHarness();
      const answers = [...lists];
      let indexes = [...(lists.at(-1) ?? [])];
      const sent: string[] = [];
      Object.assign(harness.inspectionExecutor, {
        listIndexes: async () => answers.shift() ?? indexes,
      });
      Object.assign(harness.deps, {
        executeDdl: async (command: AnyMongoDdlCommand) => {
          if (command instanceof CreateIndexCommand) {
            sent.push(`create ${command.name}`);
            const key = Object.fromEntries(command.keys.map((k) => [k.field, k.direction]));
            if (!indexes.some(({ name }) => name === command.name)) {
              indexes.push({ name: command.name, key });
            }
          }
          if (command instanceof DropIndexCommand) {
            sent.push(`drop ${command.name}`);
            indexes = indexes.filter(({ name }) => name !== command.name);
          }
        },
      });
      return { harness, sent, names: () => indexes.map(({ name }) => name) };
    }

    it('does not bring back the index it drops again', async () => {
      const { harness, sent, names } = harnessWithList([emailIndex]);

      const result = await execute(harness, [createsTwoDropsOne]);

      expect({ sent, names: names(), executed: result.assertOk().operationsExecuted }).toEqual({
        sent: ['create email_1'],
        names: ['email_1'],
        executed: 0,
      });
    });

    it('runs again as a whole when the index it keeps is gone since the check', async () => {
      const { harness, sent, names } = harnessWithList([emailIndex], [emailIndex], []);

      const result = await execute(harness, [createsTwoDropsOne]);

      expect({ sent, names: names(), executed: result.assertOk().operationsExecuted }).toEqual({
        sent: ['create name_1', 'create email_1', 'drop name_1'],
        names: ['email_1'],
        executed: 1,
      });
    });

    it('waits for an index that no after-check names', async () => {
      const { harness, sent } = harnessWithList([emailIndex, nameIndex]);

      const result = await execute(harness, [
        {
          ...createEmailIndex,
          execute: [...createEmailIndex.execute, ...createNameIndex.execute],
        },
      ]);

      expect({ sent, executed: result.assertOk().operationsExecuted }).toEqual({
        sent: ['create email_1', 'create name_1'],
        executed: 0,
      });
    });
  });

  it('reports the failure when the build fails between the check and the wait', async () => {
    const harness = harnessWithIndex({
      ddlError: mongoError(
        11000,
        'DuplicateKey',
        'E11000 duplicate key error dup key: { email: "a" }',
      ),
    });
    const answers = [harness.inspectionExecutor.indexes];
    Object.assign(harness.inspectionExecutor, { listIndexes: async () => answers.shift() ?? [] });

    const result = await execute(harness, [createEmailIndex]);

    expect({ message: result.assertNotOk().message, ddl: harness.ddlCalls }).toEqual({
      message: expect.stringContaining('the unique index email_1 cannot be built'),
      ddl: ['ddl:createIndex:users'],
    });
  });

  describe('when MongoDB refuses the repeated command', () => {
    const refusals = [
      { code: 85, codeName: 'IndexOptionsConflict' },
      { code: 86, codeName: 'IndexKeySpecsConflict' },
      { code: 13, codeName: 'Unauthorized' },
    ];
    const conflict = mongoError(85, 'IndexOptionsConflict');
    const unauthorized = mongoError(
      13,
      'Unauthorized',
      'not authorized on shop to execute command { createIndexes: "users" }',
    );
    const buildCanFail = 'The build can still fail, and MongoDB then removes the index.';
    const otherOptions = 'MongoDB has the index with other options than this op gives it.';
    const noRight =
      'The user lacks the createIndex right on database shop, which the built-in role readWrite includes.';
    const whenEnded = 'So the run cannot wait for the build, and goes on only once it has ended.';
    const failedThere =
      'An index is missing on a shard when its build failed there, for example because documents hold the same value.';
    const createThere =
      'So the run cannot create it there, and goes on only once every shard has the index with the same options.';
    const unchanged = 'The failed apply changed nothing.';

    it.each(refusals)(
      'skips the operation when the index is finished ($codeName)',
      async (refusal) => {
        const harness = harnessWithIndex({
          ddlError: mongoError(refusal.code, refusal.codeName),
          liveSchema: usersIndexedBy({}),
        });

        const plan = makePlan([createEmailIndex]);
        const result = await harness.runner.execute({
          plan,
          migrationEdges: synthEdges(plan),
          destinationContract: contractWithIndex('email_1', 'email'),
          policy: ALL_POLICY,
          frameworkComponents: [],
        });

        expect({
          executed: result.assertOk().operationsExecuted,
          ddl: harness.ddlCalls,
        }).toEqual({ executed: 0, ddl: ['ddl:createIndex:users'] });
      },
    );

    it.each([
      { refused: conflict, why: `${buildCanFail} ${otherOptions} ${whenEnded} ${unchanged}` },
      { refused: unauthorized, why: `${buildCanFail} ${noRight} ${whenEnded} ${unchanged}` },
    ])('stops while the index is being built ($refused.codeName)', async ({ refused, why }) => {
      const harness = harnessWithIndex({
        ddlError: refused,
        liveSchema: usersIndexedBy({ building: true }),
      });

      const result = await execute(harness, [createEmailIndex]);

      expect(failureFields(result.assertNotOk())).toEqual({
        code: 'MIGRATION.EXECUTION_FAILED',
        message:
          'Op index.users.create(email_1) stopped: MongoDB has not finished building index email_1 on collection users',
        why,
        meta: {
          operationId: 'index.users.create(email_1)',
          mongoCode: refused.code,
          index: 'email_1',
          collection: 'users',
          databaseUnchanged: true,
        },
      });
    });

    it.each([
      { refused: conflict, why: `${failedThere} ${otherOptions} ${createThere} ${unchanged}` },
      { refused: unauthorized, why: `${failedThere} ${noRight} ${createThere} ${unchanged}` },
    ])('stops when a shard lacks the index ($refused.codeName)', async ({ refused, why }) => {
      const harness = harnessWithIndex({
        ddlError: refused,
        liveSchema: usersIndexedBy({ missingOnShards: ['s2'] }),
      });

      const result = await execute(harness, [createEmailIndex]);

      expect(failureFields(result.assertNotOk())).toEqual({
        code: 'MIGRATION.EXECUTION_FAILED',
        message:
          'Op index.users.create(email_1) stopped: index email_1 on collection users is missing on shard s2',
        why,
        meta: {
          operationId: 'index.users.create(email_1)',
          mongoCode: refused.code,
          index: 'email_1',
          collection: 'users',
          missingOnShards: ['s2'],
          databaseUnchanged: true,
        },
      });
    });

    const gone =
      'Its build failed, for example because documents hold the same value, or somebody dropped it.';

    it.each([
      {
        refused: conflict,
        why: `${gone} The next run creates it. ${unchanged}`,
      },
      {
        refused: unauthorized,
        why: `${gone} ${noRight} So the next run cannot create it. ${unchanged}`,
      },
    ])(
      'stops when the index is gone since the list was read ($refused.codeName)',
      async ({ refused, why }) => {
        const result = await execute(harnessWithIndex({ ddlError: refused }), [createEmailIndex]);

        expect(failureFields(result.assertNotOk())).toEqual({
          code: 'MIGRATION.EXECUTION_FAILED',
          message:
            'Op index.users.create(email_1) stopped: index email_1 on collection users is no longer listed',
          why,
          meta: {
            operationId: 'index.users.create(email_1)',
            mongoCode: refused.code,
            index: 'email_1',
            collection: 'users',
            databaseUnchanged: true,
          },
        });
      },
    );
  });

  it('fails as a first run does when the build it waited for failed on repeated values', async () => {
    const harness = harnessWithIndex({
      ddlError: mongoError(
        11000,
        'DuplicateKey',
        'Index build failed: 1caf16c5: Collection app.users ( 28998 ) :: caused by :: E11000 duplicate key error collection: app.users index: email_1 dup key: { email: "a" }',
      ),
    });

    const result = await execute(harness, [createEmailIndex]);

    expect(failureFields(result.assertNotOk())).toMatchObject({
      code: 'MIGRATION.EXECUTION_FAILED',
      message:
        'Operation index.users.create(email_1) failed: the unique index email_1 cannot be built, because two documents in collection users hold the same value { email: "a" }',
      why: 'A document without the field counts as holding null. The index can be built once no two documents hold the same value of the indexed fields. The failed apply changed nothing.',
      meta: { operationId: 'index.users.create(email_1)', databaseUnchanged: true },
    });
  });

  it('reports any other error as an error of the operation', async () => {
    const refused = mongoError(112, 'WriteConflict');

    const result = await execute(harnessWithIndex({ ddlError: refused }), [createEmailIndex]);

    const failure = result.assertNotOk();
    expect({ message: failure.message, cause: failure.cause }).toEqual({
      message: 'Operation index.users.create(email_1) failed: WriteConflict',
      cause: refused,
    });
  });
});

describe('MongoMigrationRunner, a stop at the first pending migration before anything changed', () => {
  const later = dropIndex('users', [{ field: 'name', direction: 1 }]);
  const refused = mongoError(13, 'Unauthorized', 'not authorized on shop to execute command');
  const repeated = mongoError(11000, 'DuplicateKey');
  const unfinished = () => {
    const harness = makeHarness({
      ddlError: refused,
      liveSchema: usersIndexedBy({ building: true }),
    });
    harness.inspectionExecutor.indexes = [{ name: 'email_1', key: { email: 1 } }];
    return harness;
  };
  const lostConnection = () => makeHarness({ ddlError: new MongoNetworkError('closed') });
  const databases = [
    {
      database: 'with the signature of 8.0.1 and several pending migrations',
      migrations: [[createEmailIndex], [later]],
      signed: true,
      warning: /^If db migrate of Prisma 8\.0\.1 ever stopped on this database, first follow/,
      condition:
        'If db migrate of Prisma 8.0.1 never stopped on this database, or that stop is corrected as the upgrade instructions say: ',
    },
    {
      database: 'without a signature',
      migrations: [[createEmailIndex]],
      signed: false,
      warning: /^If a db migrate ever stopped part way on this database, first follow/,
      condition:
        'If no db migrate ever stopped part way on this database, or that stop is corrected as the upgrade instructions say: ',
    },
  ];

  it.each(
    databases.flatMap((database) => [
      { ...database, stop: 'an unfinished index', harness: unfinished },
      { ...database, stop: 'a missing right', harness: () => makeHarness({ ddlError: refused }) },
      { ...database, stop: 'repeated values', harness: () => makeHarness({ ddlError: repeated }) },
    ]),
  )(
    'warns first of an earlier stop, for $stop on a database $database',
    async ({ migrations, signed, warning, condition, harness }) => {
      const failure = (await runDirectories(harness(), migrations, { signed })).assertNotOk();

      const [first, ...steps] = (failure.nextActions ?? []).map(({ label }) => label);
      expect(failure.code).toBe('MIGRATION.EXECUTION_FAILED');
      expect(first).toMatch(warning);
      expect(steps.length).toBeGreaterThan(0);
      expect(steps.filter((label) => !label.startsWith(condition))).toEqual([]);
      expect(failure.why).toContain('running them again can delete documents');
      expect(failure.fix).toBe(adviceOfSteps(failure.nextActions ?? []).fix);
    },
  );

  it.each(databases)(
    'does not warn of one when the connection is lost, on a database $database',
    async ({ migrations, signed }) => {
      const failure = (
        await runDirectories(lostConnection(), migrations, { signed })
      ).assertNotOk();

      expect({ code: failure.code, nextActions: failure.nextActions }).toEqual({
        code: 'MIGRATION.EXECUTION_FAILED',
        nextActions: undefined,
      });
      expect(failure.why).not.toContain('running them again can delete documents');
    },
  );
});

describe('MongoMigrationRunner, an error that MongoDB did not raise while it creates an index', () => {
  const bug = (code?: number) => Object.assign(new TypeError('a bug'), ifDefined('code', code));

  it.each([
    { error: bug(), of: 'a TypeError' },
    { error: new InvariantError('broken'), of: 'an InvariantError' },
    { error: bug(13), of: 'an error with the number of a missing right' },
    { error: bug(85), of: 'an error with the number of a conflict' },
    { error: bug(11000), of: 'an error with the number of a duplicate key' },
  ])('comes out as it is: $of', async ({ error }) => {
    const deps = { ddlError: error };
    const repeated = makeHarness(deps);
    repeated.inspectionExecutor.indexes = [{ name: 'email_1', key: { email: 1 } }];

    await expect(execute(makeHarness(deps), [createEmailIndex])).rejects.toBe(error);
    await expect(execute(repeated, [createEmailIndex])).rejects.toBe(error);
  });

  it('comes out as it is when the schema is read after MongoDB refused to wait', async () => {
    const error = bug();
    const harness = makeHarness({ ddlError: mongoError(85, 'IndexOptionsConflict') });
    harness.inspectionExecutor.indexes = [{ name: 'email_1', key: { email: 1 } }];
    Object.assign(harness.deps, { introspectSchema: () => Promise.reject(error) });

    await expect(execute(harness, [createEmailIndex])).rejects.toBe(error);
  });
});

describe('MongoMigrationRunner, a createIndex refused after other steps of the same operation', () => {
  const steps = [dropCollection('old'), renameCollection('users', 'old'), createEmailIndex].flatMap(
    ({ execute }) => execute,
  );
  const listed = createEmailIndex.postcheck;
  const unauthorized = mongoError(13, 'Unauthorized');
  const duplicate = mongoError(
    11000,
    'DuplicateKey',
    'E11000 duplicate key error dup key: { email: "a" }',
  );
  const stopped = 'the steps that the op that stopped had already run';
  const unchecked =
    'Only if the ops without a check that this migration has already run, such as a dropCollection';

  async function stop(
    error: Error,
    operations: readonly AnyMongoMigrationOperation[],
    indexes: Record<string, unknown>[] = [],
    liveSchema?: MongoSchemaIR,
  ) {
    const harness = makeHarness({ ...ifDefined('liveSchema', liveSchema) });
    harness.inspectionExecutor.collections = [{ name: 'users' }];
    harness.inspectionExecutor.indexes = indexes;
    Object.assign(harness.deps, {
      executeDdl: async (command: AnyMongoDdlCommand) => {
        if (command instanceof CreateIndexCommand) throw error;
      },
    });
    const failure = (await runDirectories(harness, [operations])).assertNotOk();
    return {
      why: failure.why,
      again: (failure.nextActions ?? []).flatMap(({ label }) =>
        label.includes('run the command again') ? [label] : [],
      ),
    };
  }

  it.each([
    { when: 'without a check, for a missing right', error: unauthorized, postcheck: [] },
    { when: 'without a check, for repeated values', error: duplicate, postcheck: [] },
    { when: 'with a check, for a missing right', error: unauthorized, postcheck: listed },
    { when: 'with a check, for repeated values', error: duplicate, postcheck: listed },
  ])('says that the next run repeats them: $when', async ({ error, postcheck }) => {
    const { why, again } = await stop(error, [{ ...createEmailIndex, execute: steps, postcheck }]);

    expect(why).toContain(
      'The next run repeats the steps that the op that stopped had already run.',
    );
    expect(again).toEqual([
      expect.stringMatching(new RegExp(`^Only if ${stopped} can run again without harm: once `)),
    ]);
  });

  it('says it when the build it waited for fails, because the next run then starts the operation again', async () => {
    const { again } = await stop(
      duplicate,
      [{ ...createEmailIndex, execute: steps }],
      [{ name: 'email_1', key: { email: 1 } }],
    );

    expect(again).toEqual([expect.stringMatching(new RegExp(`^Only if ${stopped} can`))]);
  });

  it.each([
    {
      state: 'gone',
      live: undefined,
      says: 'The next run repeats the steps that the op that stopped had already run.',
      again: [expect.stringMatching(new RegExp(`^${unchecked}, and ${stopped}, can`))],
    },
    {
      state: 'still being built',
      live: { building: true },
      says: 'If the build fails, the next run repeats the steps that the op that stopped had already run.',
      again: [expect.stringMatching(new RegExp(`^${unchecked}, and ${stopped}, can`))],
    },
    {
      state: 'missing on a shard, after which the next run skips the operation',
      live: { missingOnShards: ['s2'] },
      says: undefined,
      again: [`${IF_UNCHECKED_MAY_REPEAT}: once every shard has the index, run the command again`],
    },
    {
      state: 'missing on a shard, and is one of two that the operation creates',
      live: { missingOnShards: ['s2'] },
      creates: [...steps, ...createIndex('users', [{ field: 'name', direction: 1 }]).execute],
      says: 'If another index of this op is not finished, the next run repeats the steps that the op that stopped had already run.',
      again: [expect.stringMatching(new RegExp(`^${unchecked}, and ${stopped}, can`))],
    },
  ])('says what the next run repeats when the listed index is $state', async (row) => {
    const { why, again } = await stop(
      unauthorized,
      [
        dropCollection('older'),
        { ...createEmailIndex, execute: 'creates' in row ? row.creates : steps },
      ],
      [{ name: 'email_1', key: { email: 1 } }],
      row.live && usersIndexedBy(row.live),
    );

    expect({
      says: /[^.]*repeats the steps[^.]*\./.exec(why ?? '')?.[0].trim(),
      again,
    }).toEqual({ says: row.says, again: row.again });
  });

  it('says it when the user may not read whether the index it waits for is finished', async () => {
    const harness = makeHarness({ ddlError: unauthorized });
    harness.inspectionExecutor.collections = [{ name: 'users' }];
    harness.inspectionExecutor.indexes = [{ name: 'email_1', key: { email: 1 } }];
    const again = 'Once the user has that right, run the command again';
    Object.assign(harness.deps, {
      introspectSchema: () =>
        Promise.reject(
          structuredError('CONTRACT.INDEX_BUILDS_READ_FAILED', 'Could not read', {
            nextActions: [
              { kind: 'user-choice', label: 'Give the right' },
              { kind: 'user-choice', label: again },
            ],
          }),
        ),
    });

    await expect(
      runDirectories(harness, [[{ ...createEmailIndex, execute: steps }]]),
    ).rejects.toMatchObject({
      nextActions: [
        { label: 'Give the right' },
        { label: expect.stringMatching(new RegExp(`^Only if ${stopped} can run again`)) },
      ],
    });
  });

  it('names them beside the operations before', async () => {
    const { again } = await stop(unauthorized, [
      dropCollection('older'),
      { ...createEmailIndex, execute: steps },
    ]);

    expect(again).toEqual([
      expect.stringMatching(new RegExp(`^${unchecked}, and ${stopped}, can run again`)),
    ]);
  });

  it('says nothing of them when only the index was to do', async () => {
    const { why, again } = await stop(unauthorized, [createEmailIndex]);

    expect(why).not.toContain('repeats');
    expect(again).toEqual([expect.stringMatching(/^Once the user may create indexes/)]);
  });
});

describe('MongoMigrationRunner, the rights of the database user', () => {
  it('names the right the user lacks to create an index the database does not have', async () => {
    const harness = makeHarness({
      ddlError: mongoError(
        13,
        'Unauthorized',
        'not authorized on shop to execute command { createIndexes: "users" }',
      ),
    });

    const result = await execute(harness, [createEmailIndex]);

    expect(failureFields(result.assertNotOk())).toEqual({
      code: 'MIGRATION.EXECUTION_FAILED',
      message:
        'Op index.users.create(email_1) failed: the database user may not create index email_1 on collection users',
      why: 'The user lacks the createIndex right on database shop, which the built-in role readWrite includes. The run goes on once the user has the right, or once somebody else has built the index. The failed apply changed nothing.',
      meta: {
        operationId: 'index.users.create(email_1)',
        mongoCode: 13,
        index: 'email_1',
        collection: 'users',
        databaseUnchanged: true,
      },
    });
  });

  describe('when the user may read the state of indexes only in some collections', () => {
    const giveRight = {
      kind: 'user-choice' as const,
      label: 'Give the database user a role that includes collStats on database shop',
    };
    const again = 'Once the user has that right, run the command again';
    const refused = structuredError(
      'CONTRACT.INDEX_BUILDS_READ_FAILED',
      'Could not read which indexes MongoDB is still building',
      {
        why: 'The database user lacks the collStats right on database shop.',
        nextActions: [giveRight, { kind: 'user-choice', label: again }],
        meta: { right: 'collStats' },
      },
    );
    const failing = (
      migrations: AnyMongoMigrationOperation[][],
      options?: Parameters<typeof runDirectories>[2],
    ) => {
      const harness = makeHarness();
      Object.assign(harness.deps, { introspectSchema: () => Promise.reject(refused) });
      return runDirectories(harness, migrations, options);
    };
    const foundDone = dropIndex('users', [{ field: 'name', direction: 1 }]);
    const changes = { ...createEmailIndex, postcheck: [] };
    const changed = 'This run has changed the database, and what it changed stays in place.';

    it.each([
      {
        when: 'the only migration changed it',
        run: () => failing([[changes]]),
        says: `${changed} Migration "001" is not recorded, so the next run starts it again.`,
      },
      {
        when: 'the run only recorded a migration that was found done',
        run: () => failing([[foundDone], [foundDone]]),
        says: `${changed} Migration "002" is not recorded. Migration "001" is recorded, so the next run starts at migration "002".`,
      },
      {
        when: 'an earlier migration of the run changed it',
        run: () => failing([[changes], [foundDone]]),
        says: `${changed} Migration "002" is not recorded. Migration "001" is recorded, so the next run starts at migration "002".`,
      },
      {
        when: 'the migrations of an extension changed it',
        run: () => failing([[foundDone]], { databaseChangedBefore: true }),
        says: `${changed} Migration "001" is not recorded, so the next run starts it again.`,
      },
      {
        when: 'db update changed a signed database',
        run: () => failing([[changes]], { planned: true }),
        says: `${changed} The database is not signed with the new contract.`,
      },
    ])(
      'says that the database has changed, and names the next run once, when $when',
      async ({ run, says }) => {
        const error = await run().then(
          () => expect.fail('the run succeeded'),
          (thrown: unknown) => thrown,
        );

        expect(error).toMatchObject({
          code: 'CONTRACT.INDEX_BUILDS_READ_FAILED',
          why: expect.stringContaining(says),
          meta: { right: 'collStats', databaseUnchanged: false },
        });
        expect(
          String(Reflect.get(Object(error), 'why')).split('the next run starts').length,
        ).toBeLessThan(3);
      },
    );

    it('says that the database is unchanged when no operation changed it', async () => {
      await expect(failing([[foundDone]])).rejects.toMatchObject({
        why: 'The database user lacks the collStats right on database shop.',
        meta: { databaseUnchanged: true },
      });
    });

    it('says before it runs again that an operation without a check runs a second time', async () => {
      await expect(failing([[dropCollection('old')]])).rejects.toMatchObject({
        nextActions: [
          giveRight,
          {
            kind: 'user-choice',
            label: `${IF_UNCHECKED_MAY_REPEAT}: ${again.charAt(0).toLowerCase()}${again.slice(1)}`,
          },
        ],
      });
    });
  });

  it('runs no operation when the user may not read which indexes are being built', async () => {
    const refused = new Error('no collStats right');
    const harness = makeHarness({
      assertIndexBuildsReadable: () => Promise.reject(refused),
    });

    await expect(execute(harness, [createEmailIndex])).rejects.toBe(refused);
    expect(harness.ddlCalls).toEqual([]);
  });
});

/** Runs each list of operations as a migration directory, `001` and on, or without one when `planned`, as `db update` does, from contract `c0`, or from the empty contract on a database without a signature. */
async function runDirectories(
  harness: Harness,
  migrations: readonly (readonly AnyMongoMigrationOperation[])[],
  {
    signed = true,
    contract = makeContract('dest'),
    planned = false,
    databaseChangedBefore = false,
  } = {},
) {
  if (signed) {
    await harness.deps.prismaCollectionOps.initSignature('app', {
      storageHash: 'c0',
      profileHash: 'dest',
    });
  }
  const contractAt = (index: number) =>
    index === migrations.length
      ? 'dest'
      : index === 0 && !signed
        ? EMPTY_CONTRACT_HASH
        : `c${index}`;
  return harness.runner.execute({
    plan: makePlan(migrations.flat()),
    migrationEdges: migrations.map((operations, index) => ({
      dirName: planned ? '' : `00${index + 1}`,
      migrationHash: `hash-${index + 1}`,
      from: contractAt(index),
      to: contractAt(index + 1),
      operationCount: operations.length,
    })),
    destinationContract: contract,
    policy: ALL_POLICY,
    frameworkComponents: [],
    databaseChangedBefore,
  });
}

const startsAgain =
  'The database is recorded at contract c0, so the next run starts at migration "001" again.';
const unchanged = 'The failed apply changed nothing.';
const extensionOnly =
  'This migration belongs to an extension, so only a new version of the extension can change its operations.';

describe('MongoMigrationRunner, a createIndex on only _id', () => {
  const createIdIndex = createIndex('users', [{ field: '_id', direction: 1 }]);
  const contract = contractWithIndex('_id_1', '_id');
  const always =
    'MongoDB creates the index on _id itself, always under this name, and does not let anyone drop it.';
  const asked = 'The contract asks for a second one, which cannot exist.';

  function harnessWithIdIndex() {
    const harness = makeHarness();
    harness.inspectionExecutor.indexes = [{ name: '_id_', key: { _id: 1 } }];
    return harness;
  }

  it.each([
    {
      when: 'the contract has the index',
      run: () => runDirectories(harnessWithIdIndex(), [[createIdIndex]], { contract }),
      why: `${always} ${asked} ${startsAgain} ${unchanged}`,
    },
    {
      when: 'the contract has the index and the database has no signature',
      run: () =>
        runDirectories(harnessWithIdIndex(), [[createIdIndex]], { contract, signed: false }),
      why: `${NO_SIGNATURE} ${always} ${asked} ${unchanged}`,
    },
    {
      when: 'only the migration.ts asks for the index',
      run: () => runDirectories(harnessWithIdIndex(), [[createIdIndex]]),
      why: `${always} The contract does not have this index, so only the createIndex call in this migration's migration.ts asks for it. ${startsAgain} ${unchanged}`,
    },
    {
      when: 'the migration belongs to an extension',
      run: () =>
        executeFromMigrationDirectory(harnessWithIdIndex(), [createIdIndex], {
          dirName: '001',
          spaceId: 'audit',
        }),
      why: `${unsignedExtension} ${always} ${extensionOnly} ${unchanged}`,
    },
    {
      when: 'db update planned it',
      run: () => execute(harnessWithIdIndex(), [createIdIndex]),
      why: `${always} ${asked} ${unchanged}`,
    },
  ])(
    'says that MongoDB makes that index itself, and who asks for another, when $when',
    async ({ run, why }) => {
      const result = await run();

      expect(failureFields(result.assertNotOk())).toEqual({
        code: 'MIGRATION.PRECHECK_FAILED',
        message:
          'Op index.users.create(_id_1) stopped: collection users already has this index, under the name _id_',
        why,
        meta: {
          operationId: 'index.users.create(_id_1)',
          collection: 'users',
          index: '_id_',
          databaseUnchanged: true,
        },
      });
    },
  );

  it('skips one named _id_ for a user who may not create indexes', async () => {
    const harness = makeHarness({ ddlError: mongoError(13, 'Unauthorized') });
    harness.inspectionExecutor.indexes = [{ name: '_id_', key: { _id: 1 } }];

    const result = await execute(harness, [
      createIndex('users', [{ field: '_id', direction: 1 }], { name: '_id_' }),
    ]);

    expect({
      executed: result.assertOk().operationsExecuted,
      ddl: harness.ddlCalls,
    }).toEqual({ executed: 0, ddl: [] });
  });

  it('says that an operation with no check, which ran before it, runs again', async () => {
    const harness = makeHarness();
    harness.inspectionExecutor.indexes = [{ name: '_id_', key: { _id: 1 } }];
    const copy = dataTransform('copy', { run: () => makeRunPlan() });

    const result = await execute(harness, [copy, createIdIndex]);

    expect(result.assertNotOk().why).toContain(
      `${asked} The next run skips an op whose check shows it already ran, and repeats one with no check, such as a copy in a dataTransform.`,
    );
  });
});

function contractWithIndex(
  name: string,
  field: string,
  { collection = 'users', ...options }: MongoSchemaIndexSettings & { collection?: string } = {},
): MongoContract {
  const indexes = [{ name, keys: [{ field, direction: 1 }], ...options }];
  return {
    ...makeContract('dest'),
    storage: {
      storageHash: 'dest',
      namespaces: {
        unbound: {
          id: 'unbound',
          kind: 'mongo-namespace',
          entries: { collection: { [collection]: { indexes } } },
        },
      },
    },
  } as unknown as MongoContract;
}

describe('MongoMigrationRunner, a createIndex whose index the database has under another name', () => {
  function harnessWithOtherName(options: MongoSchemaIndexSettings = {}) {
    const harness = makeHarness();
    harness.inspectionExecutor.indexes = [{ name: 'users_email', key: { email: 1 }, ...options }];
    return harness;
  }
  const cannotHoldBoth =
    'MongoDB cannot hold two indexes with the same keys and options, and cannot rename one.';
  const blocked = 'So email_1 cannot exist beside users_email.';
  const notInContract = 'The contract has no index named users_email on this collection.';
  const createUniqueIndex = createIndex('users', [{ field: 'email', direction: 1 }], {
    unique: true,
  });
  const later = dropIndex('users', [{ field: 'name', direction: 1 }]);
  const misnamed =
    'The contract names this index users_email, and nothing later in this run creates it under that name, so the createIndex call of this migration has the wrong name.';
  const filteredInOrder = { age: { $gt: 17 }, state: 'open' };
  const filteredInOtherOrder = { state: 'open', age: { $gt: 17 } };
  const createFiltered = (name?: string) =>
    createIndex('users', [{ field: 'email', direction: 1 }], {
      ...ifDefined('name', name),
      partialFilterExpression: filteredInOtherOrder,
    });
  const contractFiltered = contractWithIndex('users_email', 'email', {
    partialFilterExpression: filteredInOrder,
  });
  const dropEmailIndex = dropIndex('users', [{ field: 'email', direction: 1 }]);
  const named = contractWithIndex('users_email', 'email');
  const otherInContract = `${blocked} The contract has an index named users_email on this collection too.`;
  const stoppedBefore = `If db migrate of Prisma 8.0.1 stopped on this database, migrations that finished are not recorded, and running them again can delete documents: "mongo-recorded-migrations" in the upgrade instructions (${APP_UPGRADE_GUIDES_URL}) covers that case.`;
  const foundDone = createIndex('users', [{ field: 'email', direction: 1 }], {
    name: 'users_email',
  });

  describe('when its partial filter holds a BSON value', () => {
    const at = new Date('2020-01-01T00:00:00Z');
    const since = { partialFilterExpression: { at: { $gt: at } } };
    const create = createIndex('users', [{ field: 'email', direction: 1 }], since);

    it('names the index that exists', async () => {
      const failure = (await runDirectories(harnessWithOtherName(since), [[create]])).assertNotOk();

      expect(failure.message).toBe(
        'Op index.users.create(email_1) stopped: collection users already has this index, under the name users_email',
      );
    });

    it('offers no drop of an index that the contract has too', async () => {
      const strict = { locale: 'en', strength: 2 as const };
      const existing = { ...since, collation: strict };
      const harness = makeHarness();
      harness.inspectionExecutor.indexes = [
        { name: 'users_email', key: { email: 1 }, ...existing },
      ];
      const loose = createIndex('users', [{ field: 'email', direction: 1 }], {
        ...since,
        collation: { locale: 'en' },
      });

      const failure = (
        await runDirectories(harness, [[loose]], {
          contract: contractWithIndex('users_email', 'email', existing),
        })
      ).assertNotOk();

      expect(failure.why).toContain(
        'The contract has users_email too, and nothing would create it again after a drop.',
      );
      expect((failure.nextActions ?? []).map(({ label }) => label).join()).not.toMatch(
        /drop users_email/,
      );
    });
  });

  it.each([
    { of: 'other keys', index: { key: { slug: 1 } } },
    { of: 'another option', index: { key: { email: 1 }, unique: true } },
    { of: 'only _id', index: { name: '_id_', key: { _id: 1 } } },
  ])(
    'leaves a check that a user wrote about an index of $of as it is, and advises no drop of that index',
    async ({ index }) => {
      const found = { name: 'slug_unique', ...index };
      const harness = makeHarness();
      harness.inspectionExecutor.indexes = [found];
      const [check] = createEmailIndex.precheck;
      if (check === undefined) throw new Error('createIndex has a precheck');
      const operation = {
        ...createEmailIndex,
        precheck: [{ ...check, description: `no ${found.name}`, filter: nameIs(found.name) }],
      };

      const failure = (await runDirectories(harness, [[operation]])).assertNotOk();

      expect(failure.message).toBe(
        `Operation index.users.create(email_1) failed during precheck: no ${found.name}`,
      );
      expect(JSON.stringify(failure.nextActions ?? [])).not.toMatch(/drop/);
    },
  );

  it.each([
    {
      when: 'that the contract has no index of that name',
      run: () => runDirectories(harnessWithOtherName(), [[createEmailIndex]]),
      why: `${cannotHoldBoth} ${blocked} ${notInContract} ${startsAgain} ${unchanged}`,
    },
    {
      when: 'the same when a later migration is pending',
      run: () => runDirectories(harnessWithOtherName(), [[createEmailIndex], [later]]),
      why: `${stoppedBefore} ${cannotHoldBoth} ${blocked} ${notInContract} ${startsAgain} ${unchanged}`,
    },
    {
      when: 'the same after a migration that was found done and is not recorded',
      run: () =>
        runDirectories(harnessWithOtherName(), [[foundDone], [createEmailIndex]], {
          signed: false,
        }),
      why: `${NO_SIGNATURE} ${cannotHoldBoth} ${blocked} ${notInContract} ${unchanged}`,
    },
    {
      when: 'the same on a database without a signature',
      run: () => runDirectories(harnessWithOtherName(), [[createEmailIndex]], { signed: false }),
      why: `${NO_SIGNATURE} ${cannotHoldBoth} ${blocked} ${notInContract} ${unchanged}`,
    },
    {
      when: 'the same for a unique index',
      run: () => runDirectories(harnessWithOtherName({ unique: true }), [[createUniqueIndex]]),
      why: `${cannotHoldBoth} ${blocked} ${notInContract} ${startsAgain} ${unchanged}`,
    },
    {
      when: 'to correct the call when only its name differs from the contract',
      run: () => runDirectories(harnessWithOtherName(), [[createEmailIndex]], { contract: named }),
      why: `${cannotHoldBoth} ${misnamed} ${startsAgain} ${unchanged}`,
    },
    {
      when: 'to correct the call when an earlier migration of the run made the index under the name the contract has',
      run: () =>
        runDirectories(harnessWithOtherName(), [[foundDone], [createEmailIndex]], {
          contract: named,
          signed: false,
        }),
      why: `${NO_SIGNATURE} ${cannotHoldBoth} ${misnamed} ${unchanged}`,
    },
    {
      when: 'to correct the call when the partial filter has its fields in another order in the contract',
      run: () =>
        runDirectories(
          harnessWithOtherName({ partialFilterExpression: filteredInOtherOrder }),
          [[createFiltered()]],
          { contract: contractFiltered },
        ),
      why: `${cannotHoldBoth} ${misnamed} ${startsAgain} ${unchanged}`,
    },
    {
      when: 'to correct the call and to remove a later drop of the index',
      run: () =>
        runDirectories(
          harnessWithOtherName(),
          [
            [
              createEmailIndex,
              dropIndex('users', [{ field: 'email', direction: 1 }], { name: 'users_email' }),
            ],
          ],
          { contract: named },
        ),
      why: `${cannotHoldBoth} ${misnamed} A later dropIndex call of this run would drop users_email. ${startsAgain} ${unchanged}`,
    },
    {
      when: "to wait for a new version of the extension when only the name in the extension's call differs from the contract",
      run: () => {
        const plan = { ...makePlan([createEmailIndex]), spaceId: 'audit' };
        return harnessWithOtherName().runner.execute({
          plan,
          migrationEdges: synthEdges(plan).map((edge) => ({ ...edge, dirName: '001' })),
          destinationContract: named,
          policy: ALL_POLICY,
          frameworkComponents: [],
        });
      },
      why: `${unsignedExtension} ${cannotHoldBoth} ${misnamed} ${extensionOnly} ${unchanged}`,
    },
    {
      when: 'that the contract has the name too, when a later migration creates it again under that name',
      run: () =>
        runDirectories(harnessWithOtherName(), [[createEmailIndex], [dropEmailIndex, foundDone]], {
          contract: named,
        }),
      why: `${stoppedBefore} ${cannotHoldBoth} ${otherInContract} ${startsAgain} ${unchanged}`,
    },
    {
      when: 'the same when a later operation renames the collection first',
      run: () =>
        runDirectories(
          harnessWithOtherName(),
          [
            [
              createEmailIndex,
              renameCollection('users', 'members'),
              createIndex('members', [{ field: 'email', direction: 1 }], { name: 'users_email' }),
            ],
          ],
          { contract: contractWithIndex('users_email', 'email', { collection: 'members' }) },
        ),
      why: `${cannotHoldBoth} ${otherInContract} ${startsAgain} ${unchanged}`,
    },
    {
      when: "that the contract has the name too, when the contract's index of that name has other keys",
      run: () =>
        runDirectories(harnessWithOtherName(), [[createEmailIndex]], {
          contract: contractWithIndex('users_email', 'name'),
        }),
      why: `${cannotHoldBoth} ${otherInContract} ${startsAgain} ${unchanged}`,
    },
    {
      when: "that the contract has the name too, when the contract's index of that name has the same keys and other options",
      run: () =>
        runDirectories(harnessWithOtherName(), [[createEmailIndex]], {
          contract: contractWithIndex('users_email', 'email', { unique: true }),
        }),
      why: `${cannotHoldBoth} ${otherInContract} ${startsAgain} ${unchanged}`,
    },
    {
      when: 'that only a new version of the extension can change its migration',
      run: () =>
        executeFromMigrationDirectory(harnessWithOtherName(), [createEmailIndex], {
          dirName: '001',
          spaceId: 'audit',
        }),
      why: `${unsignedExtension} ${cannotHoldBoth} ${blocked} ${notInContract} ${extensionOnly} ${unchanged}`,
    },
    {
      when: 'the same when db update planned the index',
      run: () => execute(harnessWithOtherName(), [createEmailIndex]),
      why: `${cannotHoldBoth} ${blocked} ${notInContract} ${unchanged}`,
    },
  ])('names the index, and says $when', async ({ run, why }) => {
    const result = await run();

    expect(failureFields(result.assertNotOk())).toEqual({
      code: 'MIGRATION.PRECHECK_FAILED',
      message:
        'Op index.users.create(email_1) stopped: collection users already has this index, under the name users_email',
      why,
      meta: {
        operationId: 'index.users.create(email_1)',
        collection: 'users',
        index: 'users_email',
        databaseUnchanged: true,
      },
    });
  });

  it('finds the index done once the call has the right name, though the contract orders the filter differently', async () => {
    const live = new MongoSchemaIndex({
      name: 'users_email',
      keys: [{ field: 'email', direction: 1 }],
      partialFilterExpression: filteredInOtherOrder,
    });
    const harness = makeHarness({
      liveSchema: new MongoSchemaIR(
        [new MongoSchemaCollection({ name: 'users', indexes: [live] })],
        { fromDatabase: true },
      ),
    });
    harness.inspectionExecutor.indexes = [
      { name: 'users_email', key: { email: 1 }, partialFilterExpression: filteredInOtherOrder },
    ];

    const result = await runDirectories(harness, [[createFiltered('users_email')]], {
      contract: contractFiltered,
    });

    expect({
      executed: result.assertOk().operationsExecuted,
      ddl: harness.ddlCalls,
    }).toEqual({ executed: 0, ddl: ['ddl:createIndex:users'] });
  });

  describe('in a collection with a default collation', () => {
    const reported = (strength: number) => ({
      locale: 'en',
      caseLevel: false,
      caseFirst: 'off',
      strength,
      numericOrdering: false,
      alternate: 'non-ignorable',
      maxVariable: 'punct',
      normalization: false,
      backwards: false,
      version: '57.1',
    });
    const inheriting = { name: 'any_case', key: { email: 1 }, collation: reported(2) };
    const simple = { name: 'by_bytes', key: { email: 1 } };
    const strength3 = { name: 'by_letters', key: { email: 1 }, collation: reported(3) };
    function harnessWithIndexes(...indexes: Record<string, unknown>[]) {
      const harness = makeHarness();
      harness.inspectionExecutor.collections = [
        { name: 'users', options: { collation: reported(2) } },
      ];
      harness.inspectionExecutor.indexes = indexes;
      return harness;
    }
    const create = (options?: Parameters<typeof createIndex>[2]) =>
      createIndex('users', [{ field: 'email', direction: 1 }], options);
    const stopped = (name: string, found: string) =>
      `Op index.users.create(${name}) stopped: collection users already has this index, under the name ${found}`;

    it.each([
      { writes: 'no collation', collation: undefined, found: 'any_case' },
      { writes: 'the default', collation: { locale: 'en', strength: 2 }, found: 'any_case' },
      { writes: 'simple', collation: { locale: 'simple' }, found: 'by_bytes' },
      { writes: 'part of one', collation: { locale: 'en' }, found: 'by_letters' },
    ])('names the index it has, when the call writes $writes', async ({ collation, found }) => {
      for (const indexes of [
        [simple, inheriting, strength3],
        [strength3, inheriting, simple],
      ]) {
        const result = await execute(harnessWithIndexes(...indexes), [
          create(ifDefined('collation', collation)),
        ]);

        expect(result.assertNotOk().message).toBe(stopped('email_1', found));
      }
    });

    it.each([
      { when: 'no collation', collation: undefined, wrongName: true },
      { when: 'the default', collation: { locale: 'en', strength: 2 }, wrongName: true },
      { when: 'simple', collation: { locale: 'simple' }, wrongName: false },
      { when: 'only the locale', collation: { locale: 'en' }, wrongName: false },
    ])(
      'takes the name in the call for wrong only when the contract has the same index under the other: it writes $when',
      async ({ collation, wrongName }) => {
        const result = await runDirectories(harnessWithIndexes(inheriting), [[create()]], {
          contract: contractWithIndex('any_case', 'email', ifDefined('collation', collation)),
        });

        const failure = result.assertNotOk();
        expect({
          message: failure.message,
          wrongName: failure.why?.includes('has the wrong name'),
          otherInContract: failure.why?.includes('The contract has an index named any_case'),
        }).toEqual({
          message: stopped('email_1', 'any_case'),
          wrongName,
          otherInContract: !wrongName,
        });
      },
    );

    const createExact = create({ name: 'exact', collation: { locale: 'en' } });
    const says =
      'The check compares only the collation fields that are written. Index any_case has strength: 2, which the collation of exact leaves out. MongoDB fills in a value of its own there, usually strength: 3, and can then hold both indexes.';
    const bothIf =
      'The two can exist together only if the collation of exact differs from that of any_case, and the check sees only a difference that is written.';
    const notInContract = 'The contract has no index named any_case on this collection.';
    const createUniqueExact = create({ name: 'exact', unique: true, collation: { locale: 'en' } });
    const hasBoth = contractWithIndex('any_case', 'email', {
      collation: { locale: 'en', strength: 2 },
    });
    const contractToo =
      'The contract has any_case too, and nothing would create it again after a drop.';
    const runFor = (spaceId: string, dirName?: string) => {
      const plan = { ...makePlan([createExact]), spaceId };
      return harnessWithIndexes(inheriting).runner.execute({
        plan,
        migrationEdges: synthEdges(plan).map((edge) => ({
          ...edge,
          ...ifDefined('dirName', dirName),
        })),
        destinationContract: hasBoth,
        policy: ALL_POLICY,
        frameworkComponents: [],
      });
    };

    it.each([
      {
        source: 'an application migration',
        run: () => runDirectories(harnessWithIndexes(inheriting), [[createExact]]),
        why: `${says} ${bothIf} ${notInContract} ${startsAgain} ${unchanged}`,
      },
      {
        source: "an extension's migration",
        run: () =>
          executeFromMigrationDirectory(harnessWithIndexes(inheriting), [createExact], {
            dirName: '001',
            spaceId: 'audit',
          }),
        why: `${unsignedExtension} ${says} ${bothIf} ${notInContract} ${extensionOnly} ${unchanged}`,
      },
      {
        source: 'db update',
        run: () => execute(harnessWithIndexes(inheriting), [createExact]),
        why: `${says} ${bothIf} ${notInContract} ${unchanged}`,
      },
      {
        source: 'a unique index',
        run: () =>
          runDirectories(harnessWithIndexes({ ...inheriting, unique: true }), [
            [createUniqueExact],
          ]),
        why: `${says} ${bothIf} ${notInContract} ${startsAgain} ${unchanged}`,
      },
      {
        source: 'an application migration whose contract has both',
        run: () =>
          runDirectories(harnessWithIndexes(inheriting), [[createExact]], { contract: hasBoth }),
        why: `${says} ${bothIf} ${contractToo} ${startsAgain} ${unchanged}`,
      },
      {
        source: 'a contract that has both and orders the partial filter differently',
        run: () =>
          runDirectories(
            harnessWithIndexes({ ...inheriting, partialFilterExpression: filteredInOtherOrder }),
            [
              [
                create({
                  name: 'exact',
                  collation: { locale: 'en' },
                  partialFilterExpression: filteredInOtherOrder,
                }),
              ],
            ],
            {
              contract: contractWithIndex('any_case', 'email', {
                collation: { locale: 'en', strength: 2 },
                partialFilterExpression: filteredInOrder,
              }),
            },
          ),
        why: `${says} ${bothIf} ${contractToo} ${startsAgain} ${unchanged}`,
      },
      {
        source: "an extension's migration whose contract has both",
        run: () => runFor('audit', '001'),
        why: `${unsignedExtension} ${says} ${bothIf} ${contractToo} ${extensionOnly} ${unchanged}`,
      },
      {
        source: 'db update when the contract has both',
        run: () => runFor('app'),
        why: `${says} ${bothIf} ${contractToo} ${unchanged}`,
      },
      {
        source: 'a contract with another index of the name that was found',
        run: () =>
          runDirectories(harnessWithIndexes(inheriting), [[createExact]], {
            contract: contractWithIndex('any_case', 'name'),
          }),
        why: `${says} ${bothIf} The contract has an index named any_case on this collection too. ${startsAgain} ${unchanged}`,
      },
    ])(
      'names the collation field that is not written, and what MongoDB needs to hold both, for $source',
      async ({ run, why }) => {
        const result = await run();

        expect(failureFields(result.assertNotOk())).toEqual({
          code: 'MIGRATION.PRECHECK_FAILED',
          message:
            'Op index.users.create(exact) stopped: index any_case of collection users has the same keys, and a collation that index exact does not say it differs from',
          why,
          meta: {
            operationId: 'index.users.create(exact)',
            collection: 'users',
            index: 'any_case',
            databaseUnchanged: true,
          },
        });
      },
    );
  });

  it.each([
    {
      when: 'the index has another name',
      run: () => runDirectories(harnessWithOtherName(), [[createEmailIndex]]),
      first: 'To have the index as email_1, drop users_email: the next run creates email_1',
    },
    {
      when: 'the call has the wrong name',
      run: () => runDirectories(harnessWithOtherName(), [[createEmailIndex]], { contract: named }),
      first:
        'If no database has finished this migration, give its createIndex call the name users_email',
    },
    {
      when: 'the user may not create it',
      run: () =>
        execute(makeHarness({ ddlError: mongoError(13, 'Unauthorized') }), [createEmailIndex]),
      first:
        'Give the database user a role that includes createIndex on the database, such as readWrite, or have somebody else build the index',
    },
  ])('carries its steps out of the run when $when', async ({ run, first }) => {
    const { nextActions, fix } = (await run()).assertNotOk();

    expect({ label: nextActions?.[0]?.label, inProse: fix?.startsWith(`${first}.`) }).toEqual({
      label: first,
      inProse: true,
    });
  });

  it.each([
    {
      database: 'with the signature of 8.0.1 and several pending migrations',
      migrations: [[createUniqueIndex], [later]],
      signed: true,
      first: /^If db migrate of Prisma 8\.0\.1 ever stopped on this database, first follow/,
      condition:
        'If db migrate of Prisma 8.0.1 never stopped on this database, or that stop is corrected as the upgrade instructions say: ',
      adopt: [],
    },
    {
      database: 'without a signature',
      migrations: [[createUniqueIndex]],
      signed: false,
      first: /^If a db migrate ever stopped part way on this database, first follow/,
      condition:
        'If no db migrate ever stopped part way on this database, or that stop is corrected as the upgrade instructions say: ',
      adopt: [
        'if it was set up another way than with db migrate, and already matches the contract, adopt it with db sign, with the same --db and --config as this command, and with --no-advance-ref unless this is your development database',
      ],
    },
  ])(
    'puts the warning about an earlier stop first, and makes each own step depend on it, on a database $database',
    async ({ migrations, signed, first, condition, adopt }) => {
      const result = await runDirectories(harnessWithOtherName({ unique: true }), migrations, {
        signed,
      });

      const { nextActions = [], fix } = result.assertNotOk();
      const own = otherNameSteps({
        source: 'appMigration',
        found: 'users_email',
        creates: 'email_1',
        unique: true,
        inContract: false,
        wrongName: false,
        droppedLater: false,
      }).nextActions;
      const [warning, ...steps] = nextActions;
      expect(warning).toMatchObject({ kind: 'open-url', label: expect.stringMatching(first) });
      expect(steps.map(({ label }) => label)).toEqual([
        ...adopt.map((label) => `${condition}${label}`),
        ...own.map(({ label }) => `${condition}${label.charAt(0).toLowerCase()}${label.slice(1)}`),
      ]);
      expect(
        steps.slice(adopt.length).map(({ kind, command, url }) => ({ kind, command, url })),
      ).toEqual(own.map(({ kind, command, url }) => ({ kind, command, url })));
      expect(fix).toBe(adviceOfSteps(nextActions).fix);
    },
  );

  it('gives only its own steps, each with its condition once, after an unsigned start that changed the database', async () => {
    const result = await runDirectories(
      harnessWithOtherName(),
      [[dropCollection('old'), createEmailIndex]],
      { signed: false },
    );

    const { nextActions, fix } = result.assertNotOk();
    const own = otherNameSteps({
      source: 'appMigration',
      found: 'users_email',
      creates: 'email_1',
      unique: false,
      inContract: false,
      wrongName: false,
      droppedLater: false,
      rerunOnlyIf: IF_UNCHECKED_MAY_REPEAT,
    });
    expect({ nextActions, fix }).toEqual(own);
    expect(
      own.nextActions.filter(({ label }) => label.startsWith(IF_UNCHECKED_MAY_REPEAT)),
    ).toHaveLength(2);
  });

  describe('after an operation of the migration that would run a second time', () => {
    const noCheck = `${IF_UNCHECKED_MAY_REPEAT}: `;
    const anyCase = { locale: 'en', strength: 2 };
    const exact = createIndex('users', [{ field: 'email', direction: 1 }], {
      name: 'exact',
      collation: { locale: 'en' },
    });
    const idIndex = createIndex('users', [{ field: '_id', direction: 1 }]);
    const refusedRight = mongoError(13, 'Unauthorized');
    const unfinished = (state: Parameters<typeof usersIndexedBy>[0]) => {
      const harness = makeHarness({ liveSchema: usersIndexedBy(state) });
      harness.inspectionExecutor.indexes = [{ name: 'email_1', key: { email: 1 } }];
      return harness;
    };
    const withIndex = (index: Record<string, unknown>) => {
      const harness = makeHarness();
      harness.inspectionExecutor.indexes = [index];
      return harness;
    };
    /** Refuses the createIndex and no other command. */
    const refusing = (error: Error, harness: Harness) => {
      const { executeDdl } = harness.deps;
      Object.assign(harness.deps, {
        executeDdl: (command: Parameters<typeof executeDdl>[0]) =>
          command.kind === 'createIndex' ? Promise.reject(error) : executeDdl(command),
      });
      return harness;
    };
    const lackingRight = (harness: Harness) => refusing(refusedRight, harness);

    it.each([
      { stop: 'another name', harness: harnessWithOtherName, create: createEmailIndex, drops: 1 },
      {
        stop: 'the wrong name in the call',
        harness: harnessWithOtherName,
        create: createEmailIndex,
        contract: named,
        drops: 0,
      },
      {
        stop: 'a collation that may be another one',
        harness: () => withIndex({ name: 'any_case', key: { email: 1 }, collation: anyCase }),
        create: exact,
        drops: 1,
      },
      {
        stop: 'an index on only _id',
        harness: () => withIndex({ name: '_id_', key: { _id: 1 } }),
        create: idIndex,
        drops: 0,
      },
      {
        stop: 'no right',
        harness: () => lackingRight(makeHarness()),
        create: createEmailIndex,
        drops: 0,
      },
      {
        stop: 'repeated values',
        harness: () => refusing(mongoError(11000, 'DuplicateKey'), makeHarness()),
        create: createEmailIndex,
        drops: 0,
      },
      {
        stop: 'a build that goes on',
        harness: () => lackingRight(unfinished({ building: true })),
        create: createEmailIndex,
        drops: 0,
      },
      {
        stop: 'an index that a shard lacks',
        harness: () => lackingRight(unfinished({ missingOnShards: ['s2'] })),
        create: createEmailIndex,
        drops: 0,
      },
    ])(
      'says first that this must do no harm, in each step that runs the command again or drops an index: $stop',
      async ({ harness, create, contract, drops }) => {
        const result = await runDirectories(harness(), [[dropCollection('old'), create]], {
          ...ifDefined('contract', contract),
        });

        const labels = (result.assertNotOk().nextActions ?? []).map(({ label }) => label);
        const risky = labels.filter((label) =>
          /run the command again|drop (users_email|any_case)/.test(label),
        );
        expect(risky.length).toBe(drops + 1);
        expect(risky.filter((label) => !label.startsWith(noCheck))).toEqual([]);
        expect(labels.filter((label) => label.startsWith(noCheck))).toEqual(risky);
      },
    );

    it('says so for every operation when the run skips none', async () => {
      const harness = harnessWithOtherName();
      harness.inspectionExecutor.indexes.push({ name: 'name_1', key: { name: 1 } });

      const result = await execute(harness, [later, createEmailIndex], {
        prechecks: true,
        postchecks: false,
        idempotencyChecks: true,
      });

      expect(result.assertNotOk().nextActions?.[0]?.label).toBe(
        'Only if the ops that this migration has already run can run again without harm: to have the index as email_1, drop users_email: the next run creates email_1',
      );
    });
  });

  it('keeps the general message when the operation creates several indexes', async () => {
    const createName = createIndex('users', [{ field: 'name', direction: 1 }]);

    const result = await execute(harnessWithOtherName(), [
      {
        ...createEmailIndex,
        precheck: [...createName.precheck, ...createEmailIndex.precheck],
        execute: [...createName.execute, ...createEmailIndex.execute],
        postcheck: [...createName.postcheck, ...createEmailIndex.postcheck],
      },
    ]);

    expect(result.assertNotOk().message).toBe(
      'Operation index.users.create(email_1) failed during precheck: no index with the same keys and options exists on users',
    );
  });

  it('keeps the general message when the failed check is about another collection', async () => {
    const [, sameIndexCheck] = createIndex('accounts', [{ field: 'email', direction: 1 }]).precheck;
    if (sameIndexCheck === undefined) throw new Error('createIndex has no second precheck');

    const result = await execute(harnessWithOtherName(), [
      { ...createEmailIndex, precheck: [sameIndexCheck] },
    ]);

    expect(result.assertNotOk().message).toBe(
      'Operation index.users.create(email_1) failed during precheck: no index with the same keys and options exists on accounts',
    );
  });
});
