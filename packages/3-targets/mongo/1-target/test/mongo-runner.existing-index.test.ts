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
import { APP_UPGRADE_GUIDES_URL } from '@internal/utils/upgrade-guides';
import { MongoServerError } from 'mongodb';
import { describe, expect, it } from 'vitest';
import {
  createIndex,
  dataTransform,
  dropIndex,
  renameCollection,
} from '../src/core/migrations/migration-factories';
import {
  ADOPT_FIRST,
  ALL_POLICY,
  execute,
  executeFromMigrationDirectory,
  failureFields,
  type Harness,
  makeContract,
  makeHarness,
  makePlan,
  makeRunPlan,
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
    const otherOptions = 'MongoDB has the index with other options than this operation gives it.';
    const noRight =
      'The user lacks the createIndex right on database shop, which the built-in role readWrite includes.';
    const runAgain = 'then run the command again; operations that already ran are skipped.';
    const whenEnded =
      'So the run cannot wait for the build. Run the command again when the build has ended; operations that already ran are skipped.';
    const createThere =
      'So the run cannot create it there. Create the index there in mongosh, connected to mongos, with the options it has on the other shards, ' +
      runAgain;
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
          'Operation index.users.create(email_1) stopped: MongoDB has not finished building index email_1 on collection users',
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
      { refused: conflict, why: `${otherOptions} ${createThere} ${unchanged}` },
      { refused: unauthorized, why: `${noRight} ${createThere} ${unchanged}` },
    ])('stops when a shard lacks the index ($refused.codeName)', async ({ refused, why }) => {
      const harness = harnessWithIndex({
        ddlError: refused,
        liveSchema: usersIndexedBy({ missingOnShards: ['s2'] }),
      });

      const result = await execute(harness, [createEmailIndex]);

      expect(failureFields(result.assertNotOk())).toEqual({
        code: 'MIGRATION.EXECUTION_FAILED',
        message:
          'Operation index.users.create(email_1) stopped: index email_1 on collection users is missing on shard s2',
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
      'Its build failed, or somebody dropped it. If the build failed because documents hold the same value, repair them first.';

    it.each([
      {
        refused: conflict,
        why: `${gone} Then run the command again, which creates the index; operations that already ran are skipped. ${unchanged}`,
      },
      {
        refused: unauthorized,
        why: `${gone} ${noRight} So have somebody else create the index again, ${runAgain} ${unchanged}`,
      },
    ])(
      'stops when the index is gone since the list was read ($refused.codeName)',
      async ({ refused, why }) => {
        const result = await execute(harnessWithIndex({ ddlError: refused }), [createEmailIndex]);

        expect(failureFields(result.assertNotOk())).toEqual({
          code: 'MIGRATION.EXECUTION_FAILED',
          message:
            'Operation index.users.create(email_1) stopped: index email_1 on collection users is no longer listed',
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
        'Operation index.users.create(email_1) failed: the database user may not create index email_1 on collection users',
      why: 'The user lacks the createIndex right on database shop. The built-in role readWrite includes it; add it to a custom role, or have somebody else build the index. Then run the command again; operations that already ran are skipped. The failed apply changed nothing.',
      meta: {
        operationId: 'index.users.create(email_1)',
        mongoCode: 13,
        index: 'email_1',
        collection: 'users',
        databaseUnchanged: true,
      },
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

/** Runs each list of operations as a migration directory, `001` and on, from contract `c0`, or from the empty contract on a database without a signature. */
async function runDirectories(
  harness: Harness,
  migrations: readonly (readonly AnyMongoMigrationOperation[])[],
  { signed = true, contract = makeContract('dest') } = {},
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
      dirName: `00${index + 1}`,
      migrationHash: `hash-${index + 1}`,
      from: contractAt(index),
      to: contractAt(index + 1),
      operationCount: operations.length,
    })),
    destinationContract: contract,
    policy: ALL_POLICY,
    frameworkComponents: [],
  });
}

const planAgain = (from: string) =>
  `then run \`prisma contract emit\`; then run \`prisma migration plan --from ${from}\`, with the answers you gave before, such as --rename; then copy what you wrote by hand in this migration and every later one into the new migration.ts, in the same order, each operation before the one that removes or drops what it reads and after the one that makes what it needs, and run that file with node if you copied anything; then delete this migration and every later one, but not the new one; then run the command again`;
const startsAgain =
  'The database is recorded at contract c0, so the next run starts at migration "001" again.';
const editIt = `If "001" itself has to change, edit its migration.ts, run it with node, and keep the contract it ends at. Only if it has to end at another contract, and if no other database has applied this migration or a later one: change the contract source; ${planAgain('c0')}. Do not change a recorded migration.`;
const skipped = 'operations that already ran are skipped.';
const unchanged = 'The failed apply changed nothing.';
const extensionOnly =
  'This migration belongs to an extension, so only a new version of the extension can change its operations.';

describe('MongoMigrationRunner, a createIndex on only _id', () => {
  const createIdIndex = createIndex('users', [{ field: '_id', direction: 1 }]);
  const contract = contractWithIndex('_id_1', '_id');
  const always =
    'MongoDB creates the index on _id itself, always under this name, and does not let anyone drop it.';
  const removeFromContract =
    'Remove this index from the contract source; then run `prisma contract emit`; then';
  const without =
    'To go on without it, if no other database has applied this migration or a later one: remove this index from the contract source;';

  function harnessWithIdIndex() {
    const harness = makeHarness();
    harness.inspectionExecutor.indexes = [{ name: '_id_', key: { _id: 1 } }];
    return harness;
  }

  it.each([
    {
      when: 'the contract has the index',
      run: () => runDirectories(harnessWithIdIndex(), [[createIdIndex]], { contract }),
      why: `${always} ${without} ${planAgain('c0')}; ${skipped} ${startsAgain} ${unchanged}`,
    },
    {
      when: 'the contract has the index and the database has no signature',
      run: () =>
        runDirectories(harnessWithIdIndex(), [[createIdIndex]], { contract, signed: false }),
      why: `${ADOPT_FIRST} ${always} ${without} ${planAgain('@empty')}; ${skipped} ${unchanged}`,
    },
    {
      when: 'only the migration.ts asks for the index',
      run: () => runDirectories(harnessWithIdIndex(), [[createIdIndex]]),
      why: `${always} The contract does not have this index, so only the createIndex call in this migration's migration.ts asks for it. Remove that call and run the file with node; then run the command again; ${skipped} ${startsAgain} ${editIt} ${unchanged}`,
    },
    {
      when: 'the migration belongs to an extension',
      run: () =>
        executeFromMigrationDirectory(harnessWithIdIndex(), [createIdIndex], {
          dirName: '001',
          spaceId: 'audit',
        }),
      why: `${always} ${extensionOnly} ${unchanged}`,
    },
    {
      when: 'db update planned it',
      run: () => execute(harnessWithIdIndex(), [createIdIndex]),
      why: `${always} ${removeFromContract} run the command again; ${skipped} ${unchanged}`,
    },
  ])(
    'says that MongoDB makes that index itself, and the way out when $when',
    async ({ run, why }) => {
      const result = await run();

      expect(failureFields(result.assertNotOk())).toEqual({
        code: 'MIGRATION.PRECHECK_FAILED',
        message:
          'Operation index.users.create(_id_1) stopped: collection users already has this index, under the name _id_',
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
      `${removeFromContract} run the command again. An operation whose check shows it already ran is skipped; an operation with no check, such as a copy in a dataTransform, runs again.`,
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
  const drop = `Drop users_email, then run the command again, which creates the index as email_1; ${skipped}`;
  const itsName =
    'give the index the name users_email in the contract source, with map: "users_email" in a Prisma schema or name: "users_email" in TypeScript;';
  const keep = `To keep users_email instead, if no other database has applied this migration or a later one: ${itsName}`;
  const createUniqueIndex = createIndex('users', [{ field: 'email', direction: 1 }], {
    unique: true,
  });
  const later = dropIndex('users', [{ field: 'name', direction: 1 }]);
  const misnamed =
    "The contract names this index users_email, and nothing later in this run creates it under that name, so the createIndex call in this migration's migration.ts has the wrong name.";
  const correctName = `${misnamed} Give it the name users_email and run the file with node; then run the command again; ${skipped}`;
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
  const dropOnly = `The contract already has an index named users_email on this collection, so leave the contract as it is. ${drop}`;
  const stoppedBefore = `If db migrate of Prisma 8.0.1 stopped on this database, first follow "mongo-recorded-migrations" in the upgrade instructions (${APP_UPGRADE_GUIDES_URL}).`;
  const foundDone = createIndex('users', [{ field: 'email', direction: 1 }], {
    name: 'users_email',
  });

  it.each([
    {
      when: 'to drop it, or to plan again from where the migration starts',
      run: () => runDirectories(harnessWithOtherName(), [[createEmailIndex]]),
      why: `${cannotHoldBoth} ${drop} ${keep} ${planAgain('c0')}. ${startsAgain} ${unchanged}`,
    },
    {
      when: 'the same when a later migration is pending',
      run: () => runDirectories(harnessWithOtherName(), [[createEmailIndex], [later]]),
      why: `${stoppedBefore} ${cannotHoldBoth} ${drop} ${keep} ${planAgain('c0')}. ${startsAgain} ${unchanged}`,
    },
    {
      when: 'to plan again after a migration that was found done and is not recorded',
      run: () =>
        runDirectories(harnessWithOtherName(), [[foundDone], [createEmailIndex]], {
          signed: false,
        }),
      why: `${ADOPT_FIRST} ${cannotHoldBoth} ${drop} ${keep} ${planAgain('c1')}. ${unchanged}`,
    },
    {
      when: 'to plan again from the empty contract',
      run: () => runDirectories(harnessWithOtherName(), [[createEmailIndex]], { signed: false }),
      why: `${ADOPT_FIRST} ${cannotHoldBoth} ${drop} ${keep} ${planAgain('@empty')}. ${unchanged}`,
    },
    {
      when: 'that repeated values are not refused meanwhile, for a unique index',
      run: () => runDirectories(harnessWithOtherName({ unique: true }), [[createUniqueIndex]]),
      why: `${cannotHoldBoth} ${drop} Until the run has built email_1, nothing refuses repeated values. ${keep} ${planAgain('c0')}. ${startsAgain} ${unchanged}`,
    },
    {
      when: 'to correct the call when only its name differs from the contract',
      run: () => runDirectories(harnessWithOtherName(), [[createEmailIndex]], { contract: named }),
      why: `${cannotHoldBoth} ${correctName} ${startsAgain} ${editIt} ${unchanged}`,
    },
    {
      when: 'to correct the call when an earlier migration of the run made the index under the name the contract has',
      run: () =>
        runDirectories(harnessWithOtherName(), [[foundDone], [createEmailIndex]], {
          contract: named,
          signed: false,
        }),
      why: `${ADOPT_FIRST} ${cannotHoldBoth} ${correctName} ${unchanged}`,
    },
    {
      when: 'to correct the call when the partial filter has its fields in another order in the contract',
      run: () =>
        runDirectories(
          harnessWithOtherName({ partialFilterExpression: filteredInOtherOrder }),
          [[createFiltered()]],
          { contract: contractFiltered },
        ),
      why: `${cannotHoldBoth} ${correctName} ${startsAgain} ${editIt} ${unchanged}`,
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
      why: `${cannotHoldBoth} ${misnamed} A later dropIndex call of this run would then drop users_email. Give the createIndex call the name users_email, remove that dropIndex call from its migration.ts, and run each file you changed with node; then run the command again; ${skipped} ${startsAgain} ${editIt} ${unchanged}`,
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
      why: `${cannotHoldBoth} ${extensionOnly} ${unchanged}`,
    },
    {
      when: 'only to drop it when a later migration creates it again under the name the contract has',
      run: () =>
        runDirectories(harnessWithOtherName(), [[createEmailIndex], [dropEmailIndex, foundDone]], {
          contract: named,
        }),
      why: `${stoppedBefore} ${cannotHoldBoth} ${dropOnly} ${startsAgain} ${editIt} ${unchanged}`,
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
      why: `${cannotHoldBoth} ${dropOnly} ${startsAgain} ${editIt} ${unchanged}`,
    },
    {
      when: "only to drop it when the contract's index of that name has other keys",
      run: () =>
        runDirectories(harnessWithOtherName(), [[createEmailIndex]], {
          contract: contractWithIndex('users_email', 'name'),
        }),
      why: `${cannotHoldBoth} ${dropOnly} ${startsAgain} ${editIt} ${unchanged}`,
    },
    {
      when: "only to drop it when the contract's index of that name has the same keys and other options",
      run: () =>
        runDirectories(harnessWithOtherName(), [[createEmailIndex]], {
          contract: contractWithIndex('users_email', 'email', { unique: true }),
        }),
      why: `${cannotHoldBoth} ${dropOnly} ${startsAgain} ${editIt} ${unchanged}`,
    },
    {
      when: "only to drop it for an extension's migration",
      run: () =>
        executeFromMigrationDirectory(harnessWithOtherName(), [createEmailIndex], {
          dirName: '001',
          spaceId: 'audit',
        }),
      why: `${cannotHoldBoth} ${extensionOnly} ${drop} ${unchanged}`,
    },
    {
      when: 'to drop it or to write its name in the contract when db update planned the index',
      run: () => execute(harnessWithOtherName(), [createEmailIndex]),
      why: `${cannotHoldBoth} ${drop} To keep users_email instead, ${itsName} then run \`prisma contract emit\`; then run the command again. ${unchanged}`,
    },
  ])('names the index, and says $when', async ({ run, why }) => {
    const result = await run();

    expect(failureFields(result.assertNotOk())).toEqual({
      code: 'MIGRATION.PRECHECK_FAILED',
      message:
        'Operation index.users.create(email_1) stopped: collection users already has this index, under the name users_email',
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
      `Operation index.users.create(${name}) stopped: collection users already has this index, under the name ${found}`;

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
          dropOnly: failure.why?.includes('leave the contract as it is'),
        }).toEqual({
          message: stopped('email_1', 'any_case'),
          wrongName,
          dropOnly: !wrongName,
        });
      },
    );

    const createExact = create({ name: 'exact', collation: { locale: 'en' } });
    const says =
      'The check compares only the collation fields that are written. Index any_case has strength: 2, which the collation of exact leaves out. MongoDB fills in a value of its own there, usually strength: 3, and can then hold both indexes.';
    const write =
      'write strength: 3 in the collation of index exact in the contract source, or the value you mean;';
    const onlyOne = `If you need only exact, drop any_case, then run the command again; ${skipped}`;
    const unguarded = 'Until the run has built exact, nothing refuses repeated values.';
    const createUniqueExact = create({ name: 'exact', unique: true, collation: { locale: 'en' } });
    const hasBoth = contractWithIndex('any_case', 'email', {
      collation: { locale: 'en', strength: 2 },
    });
    const contractToo = 'The contract has any_case too, so do not drop it.';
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
        why: `${says} ${onlyOne} To have both, if no other database has applied this migration or a later one: ${write} ${planAgain('c0')}. ${startsAgain} ${unchanged}`,
      },
      {
        source: "an extension's migration",
        run: () =>
          executeFromMigrationDirectory(harnessWithIndexes(inheriting), [createExact], {
            dirName: '001',
            spaceId: 'audit',
          }),
        why: `${says} ${extensionOnly} ${onlyOne} ${unchanged}`,
      },
      {
        source: 'db update',
        run: () => execute(harnessWithIndexes(inheriting), [createExact]),
        why: `${says} ${onlyOne} To have both, ${write} then run \`prisma contract emit\`; then run the command again. ${unchanged}`,
      },
      {
        source: 'a unique index',
        run: () =>
          runDirectories(harnessWithIndexes({ ...inheriting, unique: true }), [
            [createUniqueExact],
          ]),
        why: `${says} ${onlyOne} ${unguarded} To have both, if no other database has applied this migration or a later one: ${write} ${planAgain('c0')}. ${startsAgain} ${unchanged}`,
      },
      {
        source: 'an application migration whose contract has both',
        run: () =>
          runDirectories(harnessWithIndexes(inheriting), [[createExact]], { contract: hasBoth }),
        why: `${says} ${contractToo} To have both, if no other database has applied this migration or a later one: ${write} ${planAgain('c0')}; ${skipped} ${startsAgain} ${unchanged}`,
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
        why: `${says} ${contractToo} To have both, if no other database has applied this migration or a later one: ${write} ${planAgain('c0')}; ${skipped} ${startsAgain} ${unchanged}`,
      },
      {
        source: "an extension's migration whose contract has both",
        run: () => runFor('audit', '001'),
        why: `${says} ${contractToo} ${extensionOnly} ${unchanged}`,
      },
      {
        source: 'db update when the contract has both',
        run: () => runFor('app'),
        why: `${says} ${contractToo} To have both, ${write} then run \`prisma contract emit\`; then run the command again; ${skipped} ${unchanged}`,
      },
      {
        source: 'a contract with another index of the name that was found',
        run: () =>
          runDirectories(harnessWithIndexes(inheriting), [[createExact]], {
            contract: contractWithIndex('any_case', 'name'),
          }),
        why: `${says} ${onlyOne} ${startsAgain} ${editIt} ${unchanged}`,
      },
    ])(
      'says which collation field to write when MongoDB can hold both, for $source',
      async ({ run, why }) => {
        const result = await run();

        expect(failureFields(result.assertNotOk())).toEqual({
          code: 'MIGRATION.PRECHECK_FAILED',
          message:
            'Operation index.users.create(exact) stopped: index any_case of collection users has the same keys, and a collation that index exact does not say it differs from',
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
