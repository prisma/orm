import type { PrismaCollectionOperations } from '@internal/family-mongo/control-adapter';
import {
  type DatabasePolicies,
  DEFAULT_DATABASE_POLICIES,
  PRISMA_CONTRACT_SPACE_ID,
} from '@internal/framework-components/control';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import { ifDefined } from '@internal/utils/defined';
import { describe, expect, it } from 'vitest';
import {
  collMod,
  createIndex,
  dataTransform,
  dropCollection,
  rawAggregate,
  rawUpdateMany,
  renameCollection,
  setValidation,
} from '../src/core/migrations/migration-factories';
import { newApplyProgress } from '../src/core/migrations/mongo-apply-progress';
import { outCopyRerunText } from '../src/core/migrations/mongo-out-copy-reruns';
import { recordedMigrationsText } from '../src/core/migrations/mongo-recorded-migrations';
import {
  ALL_POLICY,
  type Harness,
  makeContract,
  makeHarness,
  makePlan,
  NOOP_SIGNATURE_OPS,
} from './mongo-runner-harness';

const unchecked = (name: string) =>
  dataTransform(name, { run: () => rawUpdateMany('users', {}, { $inc: { n: 1 } }) });

const checked = (name: string) =>
  dataTransform(name, {
    check: { source: () => rawAggregate('users', [{ $match: { n: null } }]) },
    run: () => rawUpdateMany('users', { n: null }, { $set: { n: 1 } }),
  });

/** Runs each list of operations as a migration, from a database without a signature. */
async function runMigrations(
  harness: Harness,
  migrations: readonly (readonly AnyMongoMigrationOperation[])[],
  spaceId = 'app',
  policiesInForce?: DatabasePolicies,
) {
  const contracts = [EMPTY_CONTRACT_HASH, ...migrations.map((_, index) => `c${index + 1}`)];
  contracts[contracts.length - 1] = 'dest';
  return harness.runner.execute({
    plan: { ...makePlan(migrations.flat()), spaceId },
    migrationEdges: migrations.map((operations, index) => ({
      dirName: `00${index + 1}`,
      migrationHash: `hash-${index + 1}`,
      from: contracts[index] ?? '',
      to: contracts[index + 1] ?? '',
      operationCount: operations.length,
    })),
    destinationContract: makeContract('dest'),
    policy: ALL_POLICY,
    ...ifDefined('policiesInForce', policiesInForce),
    frameworkComponents: [],
  });
}

/** A harness whose signature is what the runner wrote last, and the hashes it wrote. */
function harnessWithSignature(ddlError?: unknown) {
  const written: string[] = [];
  const write = (storageHash: string) => {
    written.push(storageHash);
    return Promise.resolve(true);
  };
  const harness = makeHarness({
    ddlError,
    prismaCollectionOps: {
      ...NOOP_SIGNATURE_OPS,
      readSignature: async () => {
        const storageHash = written.at(-1);
        return storageHash === undefined
          ? null
          : { storageHash, profileHash: 'dest', updatedAt: new Date(0), invariants: [] };
      },
      initSignature: (_space, { storageHash }) => write(storageHash),
      updateSignature: (_space, _expected, { storageHash }) => write(storageHash),
    },
  });
  return { harness, written };
}

describe('MongoMigrationRunner, a run whose second migration stops', () => {
  it('says what a re-run repeats of the migration that stopped only', async () => {
    const duplicate = Object.assign(new Error('E11000 duplicate key'), {
      name: 'MongoServerError',
      code: 11000,
    });
    const { harness, written } = harnessWithSignature(duplicate);

    const result = await runMigrations(harness, [
      [unchecked('first')],
      [createIndex('users', [{ field: 'n', direction: 1 }], { unique: true })],
    ]);

    const why = result.assertNotOk().why;
    expect(written).toEqual(['c1']);
    expect(why).toContain('operations that already ran are skipped');
    expect(why).not.toContain('an operation with no check');
  });

  it.each([
    { database: 'with a signature', written: [EMPTY_CONTRACT_HASH] },
    { database: 'without a signature', written: [] },
  ])(
    'records nothing when the first migration waits for an index build that fails, on a database $database',
    async ({ written: before }) => {
      const duplicate = Object.assign(new Error('E11000 duplicate key'), {
        name: 'MongoServerError',
        code: 11000,
      });
      const { harness, written } = harnessWithSignature(duplicate);
      written.push(...before);
      const ledger: string[] = [];
      Object.assign(harness.deps.prismaCollectionOps, {
        writeLedgerEntries: async (
          ...[, , entries]: Parameters<PrismaCollectionOperations['writeLedgerEntries']>
        ) => {
          ledger.push(...entries.map(({ migrationName }) => migrationName));
        },
      });
      harness.inspectionExecutor.indexes = [{ name: 'n_1', key: { n: 1 }, unique: true }];

      const result = await runMigrations(harness, [
        [createIndex('users', [{ field: 'n', direction: 1 }], { unique: true })],
        [unchecked('second')],
      ]);

      expect({
        message: result.assertNotOk().message,
        ddl: harness.ddlCalls,
        ledger,
        written,
      }).toEqual({
        message: expect.stringContaining('the unique index n_1 cannot be built'),
        ddl: ['ddl:createIndex:users'],
        ledger: [],
        written: before,
      });
    },
  );

  it('reports an error it does not recognise as a failure that names the recorded migrations', async () => {
    const { harness } = harnessWithSignature();
    let runs = 0;
    const failing = dataTransform('second', {
      run: () => rawUpdateMany('users', {}, { $inc: { n: 1 } }),
    });
    const { execute } = harness.driver;
    harness.driver.execute = (command) => {
      runs += 1;
      if (runs === 2) harness.driver.failUpdateManyWith(new Error('connection dropped'));
      return execute.call(harness.driver, command) as never;
    };

    const failure = (await runMigrations(harness, [[unchecked('first')], [failing]])).assertNotOk();

    expect({ code: failure.code, message: failure.message }).toEqual({
      code: 'MIGRATION.EXECUTION_FAILED',
      message: 'Operation data_transform.second failed: connection dropped',
    });
    expect(failure.why).toContain(
      'Migration "001" is recorded, so the next run starts at migration "002". The database has a contract signature now, so do not run db sign.',
    );
  });

  it.each([
    ['records it in the Prisma contract space', PRISMA_CONTRACT_SPACE_ID, ['c1']],
    ['writes no signature in the space of the application', 'app', []],
  ])(
    '%s when every operation of the first was found done and there is no signature',
    async (_name, space, expected) => {
      const { harness, written } = harnessWithSignature();

      const result = await runMigrations(
        harness,
        [[checked('first')], [renameCollection('missing', 'renamed')]],
        space,
      );

      expect({ code: result.assertNotOk().code, written }).toEqual({
        code: 'MIGRATION.PRECHECK_FAILED',
        written: expected,
      });
    },
  );

  it.each([
    [
      'the policies changed',
      { policies: { ...DEFAULT_DATABASE_POLICIES, change: ['migrate' as const] }, signs: true },
      /policies changed.*change moved from/,
    ],
    [
      'another run signed the database first',
      { policies: DEFAULT_DATABASE_POLICIES, signs: false },
      /Another command moved the contract signature of space "app" from nothing to elsewhere.*such a transform may have run twice/,
    ],
  ])(
    'keeps the stop as the failure, and adds that %s, when it finds that out while it records a migration found done',
    async (_name, { policies, signs }, expected) => {
      const { harness } = harnessWithSignature();
      const ops = harness.deps.prismaCollectionOps;
      const { initSignature, readSignature } = ops;
      let other = false;
      Object.assign(ops, {
        readDatabaseConfig: async () => ({
          policies: other ? policies : DEFAULT_DATABASE_POLICIES,
        }),
        initSignature: async (...args: Parameters<typeof initSignature>) => {
          other = true;
          return signs ? initSignature(...args) : false;
        },
        readSignature: async (space: string) =>
          other && !signs
            ? {
                storageHash: 'elsewhere',
                profileHash: 'dest',
                updatedAt: new Date(0),
                invariants: [],
              }
            : readSignature(space),
      });
      harness.driver.failUpdateManyWith(new Error('connection dropped'));

      const failure = (
        await runMigrations(
          harness,
          [[checked('first')], [unchecked('second')]],
          'app',
          DEFAULT_DATABASE_POLICIES,
        )
      ).assertNotOk();

      expect(failure.message).toBe('Operation data_transform.second failed: connection dropped');
      expect(failure.why).toMatch(expected);
    },
  );

  describe('names the upgrade instructions for a database 8.0.1 stopped, with a signature,', () => {
    const missing = renameCollection('missing', 'renamed');
    const whyAfter = async (migrations: readonly (readonly AnyMongoMigrationOperation[])[]) => {
      const { harness } = harnessWithSignature();
      const ops = harness.deps.prismaCollectionOps;
      await ops.initSignature('app', { storageHash: EMPTY_CONTRACT_HASH, profileHash: 'dest' });
      const result = await runMigrations(harness, migrations);
      const failure = result.assertNotOk();
      expect(failure.code).toBe('MIGRATION.PRECHECK_FAILED');
      return failure.why;
    };

    it('before the advice of a check that stops the first of several pending migrations', async () => {
      expect(await whyAfter([[missing], [unchecked('second')]])).toMatch(
        /^If db migrate of Prisma 8\.0\.1 stopped on this database, first follow "mongo-recorded-migrations" in the upgrade instructions \(https:\S+\)\. /,
      );
    });

    it.each([
      ['only one migration is pending', [[missing]]],
      ['this run recorded a migration before', [[unchecked('first')], [missing]]],
      [
        'an operation of this run changed the database',
        [[unchecked('first'), missing], [unchecked('second')]],
      ],
    ])('but not when %s', async (_name, migrations) => {
      expect(await whyAfter(migrations)).not.toContain('8.0.1');
    });
  });

  it('names the operation an error stopped, also when it has nothing to add', async () => {
    const { harness } = harnessWithSignature(new Error('connection dropped'));

    const failure = (
      await runMigrations(harness, [[createIndex('users', [{ field: 'n', direction: 1 }])]])
    ).assertNotOk();

    expect(failure.code).toBe('MIGRATION.EXECUTION_FAILED');
    expect(failure.message).toMatch(
      /^Operation index\.users\.create.* failed: connection dropped$/,
    );
  });

  it('names what it skipped when a command of the second run throws', async () => {
    const { harness } = harnessWithSignature(new Error('connection dropped'));

    const failure = (
      await runMigrations(harness, [
        [checked('fill'), createIndex('users', [{ field: 'n', direction: 1 }])],
      ])
    ).assertNotOk();

    expect(failure.why).toContain('This run skipped 1 of the 2 operations of migration "001"');
  });

  it('does not say where the next run starts, or how to repair a migration, when the write of its record got no answer', async () => {
    const { harness, written } = harnessWithSignature();
    const ops = harness.deps.prismaCollectionOps;
    const answered = ops.updateSignature;
    Object.assign(ops, {
      updateSignature: async (...args: Parameters<typeof answered>) => {
        await answered(...args);
        throw new Error('connection dropped');
      },
    });

    const failure = (
      await runMigrations(harness, [[unchecked('first')], [unchecked('second')]])
    ).assertNotOk();

    expect(written).toEqual(['c1', 'dest']);
    expect(failure.why).toContain(
      'This run stopped while it recorded migration "002". Before you change a migration or run the command again, see with migration status whether it is applied.',
    );
    expect(failure.why).not.toMatch(/the next run starts|edit its migration\.ts/);
  });
});

describe('the advice after a stop', () => {
  const step = (dirName: string, start: number, end: number) => ({
    edge: { dirName, migrationHash: dirName, from: '', to: '', operationCount: end - start },
    start,
    end,
  });

  it('says nothing about a copy of a recorded migration, which no run repeats', () => {
    const copy = dataTransform('copy', {
      run: () => rawAggregate('readings', [{ $unionWith: { coll: 'old' } }, { $out: 'readings' }]),
    });
    const operations = [copy, dropCollection('old')];
    const progress = { ...newApplyProgress(), operations, finished: 1 };

    expect({
      inOneMigration: outCopyRerunText({ ...progress, migrations: [step('001', 0, 2)] }),
      recorded: outCopyRerunText({
        ...progress,
        migrations: [step('001', 0, 1), step('002', 1, 2)],
        current: 1,
      }),
    }).toEqual({
      inOneMigration: expect.stringContaining('the copy has no check, so it runs again'),
      recorded: undefined,
    });
  });

  it('names a collection with a new validator, also from the migration that stopped, by its name at the end, and not one whose validator was removed, only warns or went with the collection', () => {
    const first = step('001', 0, 7);
    const second = step('002', 7, 9);
    const text = recordedMigrationsText(
      {
        ...newApplyProgress(),
        operations: [
          setValidation('users', { bsonType: 'object' }),
          collMod('emptied', { validator: { $jsonSchema: { bsonType: 'object' } } }),
          collMod('emptied', { validator: {} }),
          setValidation('warned', { bsonType: 'object' }, { validationAction: 'warn' }),
          setValidation('gone', { bsonType: 'object' }),
          renameCollection('users', 'members'),
          dropCollection('gone'),
          setValidation('orders', { bsonType: 'object' }),
          setValidation('notReached', { bsonType: 'object' }),
        ],
        finished: 8,
        startedAt: 'c0',
        migrations: [first, second],
        current: 1,
        recorded: [first],
      },
      'cipherstash',
      undefined,
    );

    expect(text).toBe(
      'Migration "001" is recorded, so the next run starts at migration "002". MongoDB now refuses writes to collections members and orders that do not fit the new validator, also from a version of the application that still runs.',
    );
  });
});
