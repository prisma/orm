import type { MongoContract } from '@internal/mongo-contract';
import {
  ListCollectionsCommand,
  ListIndexesCommand,
  MongoFieldFilter,
} from '@internal/mongo-query-ast/control';
import {
  MongoSchemaCollection,
  MongoSchemaIndex,
  type MongoSchemaIndexOptions,
  MongoSchemaIR,
} from '@internal/mongo-schema-ir';
import { MongoServerError } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { createIndex, dataTransform, dropIndex } from '../src/core/migrations/migration-factories';
import {
  ALL_POLICY,
  execute,
  executeFromMigrationDirectory,
  failureFields,
  makeContract,
  makeHarness,
  makePlan,
  makeRunPlan,
  synthEdges,
} from './mongo-runner-harness';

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

  it('sends no step again when no after-check reads the list of its indexes', async () => {
    const harness = harnessWithIndex();
    harness.inspectionExecutor.collections = [{ name: 'users' }];
    const [indexListed] = createEmailIndex.postcheck;
    if (indexListed === undefined) throw new Error('createIndex has no postcheck');

    for (const postcheck of [
      { ...indexListed, source: new ListCollectionsCommand(), filter: nameIs('users') },
      { ...indexListed, source: new ListIndexesCommand('accounts') },
      { ...indexListed, filter: nameIs('old'), expect: 'notExists' as const },
    ]) {
      (await execute(harness, [{ ...createEmailIndex, postcheck: [postcheck] }])).assertOk();
    }

    expect(harness.ddlCalls).toEqual([]);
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
          destinationContract: contractWithEmailIndex('email_1'),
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
            'Operation index.users.create(email_1) stopped: index email_1 on collection users is no longer there',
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

  it('passes on any other error', async () => {
    const refused = mongoError(112, 'WriteConflict');
    const harness = harnessWithIndex({ ddlError: refused });

    await expect(execute(harness, [createEmailIndex])).rejects.toBe(refused);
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

describe('MongoMigrationRunner, a createIndex on only _id', () => {
  const createIdIndex = createIndex('users', [{ field: '_id', direction: 1 }]);
  const always =
    'MongoDB creates the index on _id itself, always under this name, and does not let anyone drop it.';
  const remove =
    'Remove this index from the contract source; then run `prisma contract emit`; then';
  const unchanged = 'The failed apply changed nothing.';

  it.each([
    {
      source: 'an application migration',
      directory: { dirName: '20261224T0000_id' },
      why: `${always} ${remove} delete this migration, plan again and run the command again; operations that already ran are skipped. ${unchanged}`,
    },
    {
      source: "an extension's migration",
      directory: { dirName: '20261224T0000_id', spaceId: 'audit' },
      why: `${always} This migration belongs to an extension, so only a new version of the extension can change its operations. ${unchanged}`,
    },
    {
      source: 'db update',
      directory: undefined,
      why: `${always} ${remove} run the command again; operations that already ran are skipped. ${unchanged}`,
    },
  ])('says that MongoDB makes that index itself, for $source', async ({ directory, why }) => {
    const harness = makeHarness();
    harness.inspectionExecutor.indexes = [{ name: '_id_', key: { _id: 1 } }];

    const result = await execute(harness, [createIdIndex], undefined, undefined, directory);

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
  });

  it('says that an operation with no check, which ran before it, runs again', async () => {
    const harness = makeHarness();
    harness.inspectionExecutor.indexes = [{ name: '_id_', key: { _id: 1 } }];
    const copy = dataTransform('copy', { run: () => makeRunPlan() });

    const result = await execute(harness, [copy, createIdIndex]);

    expect(result.assertNotOk().why).toContain(
      `${remove} run the command again. An operation whose check shows it already ran is skipped; an operation with no check, such as a copy in a dataTransform, runs again.`,
    );
  });
});

function contractWithEmailIndex(name: string): MongoContract {
  const indexes = [{ name, keys: [{ field: 'email', direction: 1 }] }];
  return {
    ...makeContract('dest'),
    storage: {
      storageHash: 'dest',
      namespaces: {
        unbound: {
          id: 'unbound',
          kind: 'mongo-namespace',
          entries: { collection: { users: { indexes } } },
        },
      },
    },
  } as unknown as MongoContract;
}

describe('MongoMigrationRunner, a createIndex whose index the database has under another name', () => {
  function harnessWithOtherName() {
    const harness = makeHarness();
    harness.inspectionExecutor.indexes = [{ name: 'users_email', key: { email: 1 } }];
    return harness;
  }
  const cannotHoldBoth =
    'MongoDB cannot hold two indexes with the same keys and options, and cannot rename one.';
  const giveItsName =
    'To keep users_email, give the index the name users_email in the contract source, with map: "users_email" in a Prisma schema or name: "users_email" in TypeScript; then run `prisma contract emit`;';
  const drop =
    'drop users_email, then run the command again, which creates the index as email_1; operations that already ran are skipped. The failed apply changed nothing.';

  it('names the index, and says to write its name in the schema and plan again', async () => {
    const result = await executeFromMigrationDirectory(harnessWithOtherName(), [createEmailIndex], {
      dirName: '20261224T0000_email',
    });

    expect(failureFields(result.assertNotOk())).toEqual({
      code: 'MIGRATION.PRECHECK_FAILED',
      message:
        'Operation index.users.create(email_1) stopped: collection users already has this index, under the name users_email',
      why: `${cannotHoldBoth} ${giveItsName} then, if no other database has applied this migration, delete it and plan again. Otherwise ${drop}`,
      meta: {
        operationId: 'index.users.create(email_1)',
        collection: 'users',
        index: 'users_email',
        databaseUnchanged: true,
      },
    });
  });

  it('says to run the command again when db update planned the index', async () => {
    const result = await execute(harnessWithOtherName(), [createEmailIndex]);

    expect(result.assertNotOk().why).toBe(
      `${cannotHoldBoth} ${giveItsName} then run the command again. Otherwise ${drop}`,
    );
  });

  it("says that only the extension can change an extension's migration", async () => {
    const result = await executeFromMigrationDirectory(harnessWithOtherName(), [createEmailIndex], {
      dirName: '20261224T0000_email',
      spaceId: 'audit',
    });

    expect(result.assertNotOk().why).toBe(
      `${cannotHoldBoth} This migration belongs to an extension, so only a new version of the extension can change its operations. D${drop.slice(1)}`,
    );
  });

  it('says only to drop the index when the contract the run leads to has it under that name', async () => {
    const harness = harnessWithOtherName();
    const plan = makePlan([
      createEmailIndex,
      dropIndex('users', [{ field: 'email', direction: 1 }]),
      createIndex('users', [{ field: 'email', direction: 1 }], { name: 'users_email' }),
    ]);

    const result = await harness.runner.execute({
      plan,
      migrationEdges: synthEdges(plan).map((edge) => ({ ...edge, dirName: '20261224T0000_email' })),
      destinationContract: contractWithEmailIndex('users_email'),
      policy: ALL_POLICY,
      frameworkComponents: [],
    });

    expect(result.assertNotOk().why).toBe(
      `${cannotHoldBoth} The contract already has an index named users_email on this collection, so leave the contract as it is. D${drop.slice(1)}`,
    );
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
    function harnessWithInheritingIndex() {
      const harness = makeHarness();
      harness.inspectionExecutor.collections = [
        { name: 'users', options: { collation: reported(2) } },
      ];
      harness.inspectionExecutor.indexes = [
        { name: 'any_case', key: { email: 1 }, collation: reported(2) },
      ];
      return harness;
    }
    const keys = [{ field: 'email', direction: 1 as const }];

    it.each([
      { writes: 'no collation', collation: undefined },
      { writes: 'the default in full', collation: { locale: 'en', strength: 2 } },
    ])('names the index that inherits it, for one that writes $writes', async ({ collation }) => {
      const result = await execute(harnessWithInheritingIndex(), [
        createIndex('users', keys, collation && { collation }),
      ]);

      expect(result.assertNotOk().message).toBe(
        'Operation index.users.create(email_1) stopped: collection users already has this index, under the name any_case',
      );
    });

    const says =
      'The check compares only the collation fields that are written. Index any_case has strength: 2, which the collation of exact leaves out. MongoDB fills in a value of its own there, usually strength: 3, and can then hold both indexes.';
    const write =
      'To have both, write strength: 3 in the collation of index exact in the contract source, or the value you mean; then run `prisma contract emit`; then';
    const onlyOne =
      'If you need only exact, drop any_case, then run the command again; operations that already ran are skipped. The failed apply changed nothing.';

    it.each([
      {
        source: 'an application migration',
        directory: { dirName: '20261224T0000_exact' },
        why: `${says} ${write}, if no other database has applied this migration, delete it and plan again. ${onlyOne}`,
      },
      {
        source: "an extension's migration",
        directory: { dirName: '20261224T0000_exact', spaceId: 'audit' },
        why: `${says} This migration belongs to an extension, so only a new version of the extension can change its operations. ${onlyOne}`,
      },
      {
        source: 'db update',
        directory: undefined,
        why: `${says} ${write} run the command again. ${onlyOne}`,
      },
    ])(
      'says which collation field to write when MongoDB can hold both, for $source',
      async ({ directory, why }) => {
        const result = await execute(
          harnessWithInheritingIndex(),
          [createIndex('users', keys, { name: 'exact', collation: { locale: 'en' } })],
          undefined,
          undefined,
          directory,
        );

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
