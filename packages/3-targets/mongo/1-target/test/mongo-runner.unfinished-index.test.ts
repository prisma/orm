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
import { MongoServerError } from 'mongodb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createIndex, dropCollection, dropIndex } from '../src/core/migrations/migration-factories';
import {
  ALL_POLICY,
  execute,
  failureFields,
  makeContract,
  makeHarness,
  makePlan,
  synthEdges,
} from './mongo-runner-harness';

const nameIs = (name: string) => MongoFieldFilter.eq('name', name);
const createEmailIndex = createIndex('users', [{ field: 'email', direction: 1 }]);
const mongoError = (code: number, codeName: string, errmsg = codeName) =>
  new MongoServerError({ ok: 0, code, codeName, errmsg });

function usersWithEmailIndex(state: Pick<MongoSchemaIndexOptions, 'building'>): MongoSchemaIR {
  const email = new MongoSchemaIndex({
    name: 'email_1',
    keys: [{ field: 'email', direction: 1 }],
    ...state,
  });
  return new MongoSchemaIR([new MongoSchemaCollection({ name: 'users', indexes: [email] })], {
    fromDatabase: true,
  });
}

const noCheckSentence = 'At least one op that ran has no check, so running it again repeats it.';

const refusing = (name: string, error: Error) => async (command: AnyMongoDdlCommand) => {
  if (command instanceof CreateIndexCommand && command.name === name) throw error;
};

/** The harness contract with a collection `users`. `indexes` maps the name of each index to the field it covers. */
function contractWithIndexes(indexes: Readonly<Record<string, string>>): MongoContract {
  const base = makeContract('dest');
  return {
    ...base,
    storage: {
      ...base.storage,
      namespaces: {
        unbound: {
          id: 'unbound',
          kind: 'mongo-namespace',
          entries: {
            collection: {
              users: {
                indexes: Object.entries(indexes).map(([name, field]) => ({
                  name,
                  keys: [{ field, direction: 1 }],
                })),
              },
            },
          },
        },
      },
    },
  } as unknown as MongoContract;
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

    /** A harness whose `listIndexes` reflects the create and drop commands it was sent, and a record of those commands. The first calls to `listIndexes` return `lists` in order, whatever was sent. */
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
    const conflict = mongoError(85, 'IndexOptionsConflict');
    const otherKeys = mongoError(86, 'IndexKeySpecsConflict');
    const unauthorized = mongoError(
      13,
      'Unauthorized',
      'not authorized on shop to execute command { createIndexes: "users" }',
    );
    const couldNotWait = 'Prisma could not wait for MongoDB to finish the index, because';
    const noPermission =
      'that needs the permission createIndex on database shop, which the database user lacks. The built-in role readWrite includes it.';
    const otherOptions = 'the index has other options than Prisma gives it, such as hidden.';
    const ending =
      'MongoDB removes the index if a document violates it, for example by repeating a value of a unique index. Prisma treats it as missing until MongoDB has finished it. The failed apply changed nothing.';

    it.each([conflict, otherKeys, unauthorized])(
      'skips the operation when the index is finished ($codeName)',
      async (ddlError) => {
        const harness = harnessWithIndex({ ddlError, liveSchema: usersWithEmailIndex({}) });
        const plan = makePlan([createEmailIndex]);

        const result = await harness.runner.execute({
          plan,
          migrationEdges: synthEdges(plan),
          destinationContract: makeContract('dest'),
          policy: ALL_POLICY,
          frameworkComponents: [],
          strictVerification: false,
        });

        expect({
          executed: result.assertOk().operationsExecuted,
          ddl: harness.ddlCalls,
        }).toEqual({ executed: 0, ddl: ['ddl:createIndex:users'] });
      },
    );

    it.each([
      {
        refused: conflict,
        why: `${couldNotWait} ${otherOptions} ${ending}`,
        permission: {},
      },
      {
        refused: unauthorized,
        why: `${couldNotWait} ${noPermission} ${ending}`,
        permission: { permission: 'createIndex' },
      },
    ])(
      'stops while the index is unfinished ($refused.codeName)',
      async ({ refused, why, permission }) => {
        const harness = harnessWithIndex({
          ddlError: refused,
          liveSchema: usersWithEmailIndex({ building: true }),
        });

        const result = await execute(harness, [createEmailIndex]);

        expect(failureFields(result.assertNotOk())).toEqual({
          code: 'MIGRATION.EXECUTION_FAILED',
          message:
            'Index email_1 on collection users is not finished: MongoDB is still creating it, and can still remove it',
          why,
          meta: {
            operationId: 'index.users.create(email_1)',
            mongoCode: refused.code,
            index: 'email_1',
            collection: 'users',
            ...permission,
            databaseUnchanged: true,
          },
        });
      },
    );

    it('says that an operation before has no check, only if one has none', async () => {
      const harness = harnessWithIndex({
        ddlError: conflict,
        liveSchema: usersWithEmailIndex({ building: true }),
      });
      const checked = dropIndex('posts', [{ field: 'a', direction: 1 }]);
      const unchecked = {
        ...createIndex('posts', [{ field: 'a', direction: 1 }]),
        postcheck: [],
      };
      Object.assign(harness.deps, { executeDdl: refusing('email_1', conflict) });
      const whyAfter = async (
        before: AnyMongoMigrationOperation,
        checks?: Parameters<typeof execute>[2],
      ) => (await execute(harness, [before, createEmailIndex], checks)).assertNotOk().why;

      expect(await whyAfter(checked)).toContain(
        ' Prisma treats it as missing until MongoDB has finished it. The failed apply changed nothing.',
      );
      expect(await whyAfter(unchecked)).toContain(
        ` Prisma treats it as missing until MongoDB has finished it. ${noCheckSentence} `,
      );
    });
  });

  describe('when the index has disappeared since the check', () => {
    const duplicate = mongoError(
      11000,
      'DuplicateKey',
      'E11000 duplicate key error dup key: { email: "a" }',
    );

    /** The index is in the list for the first two reads, and then no longer. */
    function harnessLosingIndex(send: (command: AnyMongoDdlCommand) => void) {
      const harness = makeHarness({ liveSchema: new MongoSchemaIR([], { fromDatabase: true }) });
      const events: string[] = [];
      let reads = 0;
      Object.assign(harness.inspectionExecutor, {
        listIndexes: async () => {
          reads += 1;
          events.push('list');
          return reads <= 2 ? [{ name: 'email_1', key: { email: 1 } }] : [];
        },
      });
      Object.assign(harness.deps, {
        executeDdl: async (command: AnyMongoDdlCommand) => {
          events.push(command.kind);
          send(command);
        },
      });
      return { harness, events };
    }

    it('evaluates the prechecks before it runs the operation', async () => {
      const { harness, events } = harnessLosingIndex(() => {});
      const [collectionListed] = createEmailIndex.precheck;
      if (collectionListed === undefined) throw new Error('createIndex has no precheck');
      const precheck = {
        ...collectionListed,
        description: 'collection users exists',
        source: new ListCollectionsCommand(),
        filter: nameIs('users'),
        expect: 'exists' as const,
      };

      const result = await execute(harness, [{ ...createEmailIndex, precheck: [precheck] }]);

      expect({ code: result.assertNotOk().code, events }).toEqual({
        code: 'MIGRATION.PRECHECK_FAILED',
        events: ['list', 'list', 'createIndex', 'list'],
      });
    });

    it('ends in the error for repeated values when they keep the index from being created', async () => {
      let sent = 0;
      const { harness, events } = harnessLosingIndex(() => {
        sent += 1;
        throw sent === 1 ? mongoError(85, 'IndexOptionsConflict') : duplicate;
      });

      const result = await execute(harness, [createEmailIndex]);

      expect({ message: result.assertNotOk().message, events }).toEqual({
        message:
          'Operation index.users.create(email_1) failed: the unique index email_1 cannot be built, because two documents in collection users hold the same value { email: "a" }',
        events: ['list', 'list', 'createIndex', 'list', 'list', 'list', 'createIndex'],
      });
    });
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
      why: 'The failed apply changed nothing.',
      meta: { operationId: 'index.users.create(email_1)', databaseUnchanged: true },
    });
  });

  it('names only the field that is null when a repeated value has several fields', async () => {
    const harness = harnessWithIndex({
      ddlError: Object.assign(
        mongoError(
          11000,
          'DuplicateKey',
          'E11000 duplicate key error dup key: { tenant: 1, code: null }',
        ),
        { keyValue: { tenant: 1, code: null } },
      ),
    });

    const plan = makePlan([createEmailIndex]);

    const result = await harness.runner.execute({
      plan,
      migrationEdges: synthEdges(plan),
      destinationContract: { ...makeContract('dest'), domain: { namespaces: {} } },
      policy: ALL_POLICY,
      frameworkComponents: [],
    });

    expect(result.assertNotOk().why).toBe(
      'The documents that collide lack "code" or hold null in it, and a document without the field counts as holding null. The failed apply changed nothing.',
    );
  });

  it('reports any other error of MongoDB with the operation that met it', async () => {
    const refused = mongoError(112, 'WriteConflict');

    const result = await execute(harnessWithIndex({ ddlError: refused }), [createEmailIndex]);

    expect(result.assertNotOk()).toMatchObject({
      code: 'MIGRATION.EXECUTION_FAILED',
      meta: { operationId: createEmailIndex.id },
      cause: refused,
    });
  });
});

describe('MongoMigrationRunner, an error that MongoDB did not raise while the run waits for an index', () => {
  const bug = (code?: number) => Object.assign(new TypeError('a bug'), ifDefined('code', code));

  it.each([
    { error: bug(), of: 'a TypeError' },
    { error: new InvariantError('broken'), of: 'an InvariantError' },
    { error: bug(13), of: 'an error with the number of a missing permission' },
    { error: bug(85), of: 'an error with the number of a conflict' },
    { error: bug(11000), of: 'an error with the number of a duplicate key' },
  ])('comes out as it is: $of', async ({ error }) => {
    const repeated = makeHarness({ ddlError: error });
    repeated.inspectionExecutor.indexes = [{ name: 'email_1', key: { email: 1 } }];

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

describe('MongoMigrationRunner, a database user who may not read whether indexes are finished', () => {
  const refused = structuredError('CONTRACT.INDEX_STATE_READ_FAILED', 'Could not read', {
    why: 'The user lacks the permission.',
    nextActions: [{ kind: 'user-choice', label: 'Give the permission' }],
    meta: { permission: 'collStats' },
  });
  const failing = (
    operations: readonly AnyMongoMigrationOperation[],
    options: { readonly databaseChangedBefore?: boolean } = {},
  ) => {
    const harness = makeHarness();
    Object.assign(harness.deps, { introspectSchema: () => Promise.reject(refused) });
    const plan = makePlan(operations);
    return harness.runner.execute({
      plan,
      migrationEdges: synthEdges(plan),
      destinationContract: makeContract('dest'),
      policy: ALL_POLICY,
      frameworkComponents: [],
      ...options,
    });
  };
  const foundDone = dropIndex('users', [{ field: 'name', direction: 1 }]);
  const changed =
    'The user lacks the permission. The changes that this run made before the error stay in the database. The run stopped in contract space "app", which is not signed with the new contract.';

  it('stops the run before its first operation', async () => {
    const harness = makeHarness({ assertIndexStateReadable: () => Promise.reject(refused) });

    await expect(execute(harness, [createEmailIndex])).rejects.toMatchObject({
      why: 'The user lacks the permission.',
      nextActions: refused.nextActions,
      meta: { permission: 'collStats', databaseUnchanged: true },
    });
    expect(harness.ddlCalls).toEqual([]);
  });

  it('is not asked when the run has no operations', async () => {
    const harness = makeHarness({ assertIndexStateReadable: () => Promise.reject(refused) });

    (await execute(harness, [])).assertOk();
  });

  it.each([
    {
      when: 'an operation of this run changed the database',
      run: () => failing([{ ...createEmailIndex, postcheck: [] }]),
      why: `${changed} ${noCheckSentence}`,
      databaseUnchanged: false,
    },
    {
      when: 'the run of another contract space changed it before',
      run: () => failing([foundDone], { databaseChangedBefore: true }),
      why: changed,
      databaseUnchanged: false,
    },
    {
      when: 'nothing has changed',
      run: () => failing([foundDone]),
      why: 'The user lacks the permission.',
      databaseUnchanged: true,
    },
  ])('says what holds of the database when $when', async ({ run, why, databaseUnchanged }) => {
    await expect(run()).rejects.toMatchObject({
      code: 'CONTRACT.INDEX_STATE_READ_FAILED',
      why,
      nextActions: refused.nextActions,
      meta: { permission: 'collStats', databaseUnchanged },
    });
  });
});

describe('MongoMigrationRunner, an unfinished index of the contract that no operation of the run creates', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const contract = contractWithIndexes({ email_1: 'email' });
  const dropOld = { ...dropCollection('old'), precheck: [], postcheck: [] };

  /** Runs `operation`. Each time the runner reads the schema, it gets the next of `schemas`, and the last one from then on. */
  async function run(
    schemas: readonly MongoSchemaIR[],
    destinationContract = contract,
    operation: AnyMongoMigrationOperation = dropOld,
  ) {
    const harness = makeHarness();
    harness.inspectionExecutor.collections = [{ name: 'old' }];
    const left = [...schemas];
    let reads = 0;
    Object.assign(harness.deps, {
      introspectSchema: async () => {
        reads += 1;
        return left.length > 1 ? left.shift() : left[0];
      },
    });
    const signed = vi.spyOn(harness.deps.prismaCollectionOps, 'initSignature');
    const plan = makePlan([operation]);
    const running = harness.runner.execute({
      plan,
      migrationEdges: synthEdges(plan),
      destinationContract,
      policy: ALL_POLICY,
      frameworkComponents: [],
    });
    await vi.runAllTimersAsync();
    const result = await running;
    return { result, reads, ddl: harness.ddlCalls, signed: signed.mock.calls.length };
  }

  const building = usersWithEmailIndex({ building: true });
  const without = new MongoSchemaIR([new MongoSchemaCollection({ name: 'users' })], {
    fromDatabase: true,
  });

  it('is waited for without a command, and then the run signs', async () => {
    const { result, ...rest } = await run([building, building, building, usersWithEmailIndex({})]);

    result.assertOk();
    expect(rest).toEqual({ reads: 4, ddl: ['ddl:dropCollection:old'], signed: 1 });
  });

  const staysApplied = 'The operations that ran before the failure stay applied.';
  const goneFact = 'MongoDB was still creating it when this run waited for it, and it is gone now';
  const removesIndexes =
    'MongoDB removes an index if a document violates it, for example by repeating a value of a unique index. No op of this run creates it, so running the same ops again does not bring it back.';

  it('stops the run as a failed wait when it is gone and nothing else differs', async () => {
    const { result, signed } = await run([building, building, without]);

    const failure = result.assertNotOk();
    expect(signed).toBe(0);
    expect(failure).toMatchObject({
      code: 'MIGRATION.EXECUTION_FAILED',
      message: `Index email_1 on collection users is missing: ${goneFact}`,
      why: `${removesIndexes} ${noCheckSentence} ${staysApplied}`,
      meta: { index: 'email_1', collection: 'users' },
    });
    expect(failure.meta).not.toHaveProperty('schemaIssues');
  });

  it('says nothing of a missing check when each operation has one', async () => {
    const checked = dropIndex('users', [{ field: 'name', direction: 1 }]);

    const { result } = await run([building, without], contract, checked);

    expect(result.assertNotOk().why).toBe(`${removesIndexes} The failed apply changed nothing.`);
  });

  const usersWith = (indexes: readonly { readonly field: string; readonly building?: true }[]) =>
    new MongoSchemaIR(
      [
        new MongoSchemaCollection({
          name: 'users',
          indexes: indexes.map(
            ({ field, ...state }) =>
              new MongoSchemaIndex({
                name: `${field}_1`,
                keys: [{ field, direction: 1 }],
                ...state,
              }),
          ),
        }),
      ],
      { fromDatabase: true },
    );
  const two = contractWithIndexes({ email_1: 'email', name_1: 'name' });
  const bothBuilding = usersWith([
    { field: 'email', building: true },
    { field: 'name', building: true },
  ]);

  it.each([
    { others: 'finished', after: usersWith([{ field: 'name' }]) },
    { others: 'still unfinished', after: usersWith([{ field: 'name', building: true }]) },
  ])(
    'names the one of several indexes that is gone while the other is $others',
    async ({ after }) => {
      const { result } = await run([bothBuilding, after], two);

      expect(result.assertNotOk()).toMatchObject({
        code: 'MIGRATION.EXECUTION_FAILED',
        message: `Index email_1 on collection users is missing: ${goneFact}`,
        meta: { index: 'email_1', collection: 'users' },
      });
    },
  );

  it('names every index that is gone', async () => {
    const { result } = await run([bothBuilding, usersWith([])], two);

    expect(result.assertNotOk()).toMatchObject({
      code: 'MIGRATION.EXECUTION_FAILED',
      message: `Index email_1 on collection users is missing: ${goneFact}`,
      why: `${removesIndexes} Index name_1 on collection users is missing, too: ${goneFact}. ${noCheckSentence} ${staysApplied}`,
      meta: { index: 'email_1', collection: 'users' },
    });
  });

  it('stops the run as a schema that differs when it is gone and something else differs', async () => {
    const { result } = await run([building, usersWith([{ field: 'extra' }])]);

    const failure = result.assertNotOk();
    expect(failure.code).toBe('MIGRATION.SCHEMA_VERIFY_FAILED');
    expect(failure.why).toContain(
      `Index email_1 on collection users is missing: ${goneFact}. ${noCheckSentence}`,
    );
    expect(failure.meta.schemaIssues).toHaveLength(2);
  });

  it('is an ordinary difference when it was missing from the start', async () => {
    const { result, reads } = await run([without]);

    const failure = result.assertNotOk();
    expect({ code: failure.code, reads }).toEqual({
      code: 'MIGRATION.SCHEMA_VERIFY_FAILED',
      reads: 1,
    });
    expect(failure.why).not.toContain('it is gone now');
  });

  it('is not waited for under another name, which the wait would not correct', async () => {
    const otherName = new MongoSchemaIndex({
      name: 'email_other',
      keys: [{ field: 'email', direction: 1 }],
      building: true,
    });

    const { result, reads } = await run([
      new MongoSchemaIR([new MongoSchemaCollection({ name: 'users', indexes: [otherName] })], {
        fromDatabase: true,
      }),
      without,
    ]);

    expect({ code: result.assertNotOk().code, reads }).toEqual({
      code: 'MIGRATION.SCHEMA_VERIFY_FAILED',
      reads: 1,
    });
  });

  it('is not waited for when something else differs, too', async () => {
    const other = new MongoSchemaIR(
      [
        new MongoSchemaCollection({
          name: 'users',
          indexes: [
            new MongoSchemaIndex({
              name: 'email_1',
              keys: [{ field: 'email', direction: 1 }],
              building: true,
            }),
            new MongoSchemaIndex({ name: 'extra_1', keys: [{ field: 'extra', direction: 1 }] }),
          ],
        }),
      ],
      { fromDatabase: true },
    );

    const { result, reads } = await run([other]);

    expect(result.assertNotOk().why).toContain(noCheckSentence);
    expect(reads).toBe(1);
  });
});
