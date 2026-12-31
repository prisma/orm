import type { PrismaCollectionOperations } from '@internal/family-mongo/control-adapter';
import {
  type DatabasePolicies,
  DEFAULT_DATABASE_POLICIES,
  migrationRunnerFailure,
  PRISMA_CONTRACT_SPACE_ID,
} from '@internal/framework-components/control';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import { ifDefined } from '@internal/utils/defined';
import { BSON, MongoNetworkError } from 'mongodb';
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
import {
  signatureMovedAfterPolicies,
  signatureMovedSinceRead,
} from '../src/core/migrations/mongo-apply-records';
import { outCopyRerunText } from '../src/core/migrations/mongo-out-copy-reruns';
import {
  recordedMigrationsText,
  stopAfterUnsignedStart,
  stopBesideOtherCommand,
  unrecordedStop,
} from '../src/core/migrations/mongo-recorded-migrations';
import {
  ALL_POLICY,
  type Harness,
  makeContract,
  makeHarness,
  makePlan,
  NOOP_SIGNATURE_OPS,
  rememberingSignatureOps,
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
  callbacks: Parameters<Harness['runner']['execute']>[0]['callbacks'] = {},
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
    callbacks,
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

    const { why, nextActions } = result.assertNotOk();
    expect(written).toEqual(['c1']);
    expect(why).not.toContain('with no check');
    expect(nextActions?.map(({ label }) => label)).toEqual([
      'Give each document in collection users its own value of the indexed fields, or remove the documents that repeat one',
      'Once no two documents hold the same value, run the command again',
    ]);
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

  it('reports a lost connection as a failure that names the recorded migrations', async () => {
    const { harness } = harnessWithSignature();
    let runs = 0;
    const failing = dataTransform('second', {
      run: () => rawUpdateMany('users', {}, { $inc: { n: 1 } }),
    });
    const { execute } = harness.driver;
    harness.driver.execute = (command) => {
      runs += 1;
      if (runs === 2)
        harness.driver.failUpdateManyWith(new MongoNetworkError('connection dropped'));
      return execute.call(harness.driver, command) as never;
    };

    const failure = (await runMigrations(harness, [[unchecked('first')], [failing]])).assertNotOk();

    expect({ code: failure.code, message: failure.message }).toEqual({
      code: 'MIGRATION.EXECUTION_FAILED',
      message: 'Operation data_transform.second failed: connection dropped',
    });
    expect(failure.why).toContain(
      'Migration "001" is recorded, so the next run starts at migration "002". The database has a contract signature now. db sign compares only the schema, so it can record data changes that have not run.',
    );
  });

  it('passes on an error that neither MongoDB nor its driver raised, and keeps what it recorded', async () => {
    const { harness, written } = harnessWithSignature();
    const bug = new TypeError('undefined is not a function');
    const { execute } = harness.driver;
    let runs = 0;
    harness.driver.execute = (command) => {
      runs += 1;
      if (runs === 2) throw bug;
      return execute.call(harness.driver, command) as never;
    };

    await expect(
      runMigrations(harness, [[unchecked('first')], [unchecked('second')]]),
    ).rejects.toBe(bug);
    expect(written).toEqual(['c1']);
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
      undefined,
    ],
    [
      'another run signed the database first',
      { policies: DEFAULT_DATABASE_POLICIES, signs: false },
      /^Another command changed this database at the same time\. If that one stopped with an error, first do what its error says\. Run the command again only once it has ended\. .*Another command moved the contract signature of space "app" from nothing to elsewhere.*A data transform that is not safe to run twice may have run twice/,
      [
        'Once the other command has ended, and what its error says is done if it stopped with one, fix what stopped this run: Operation data_transform.second failed: connection dropped',
        'Wait until the other command has ended, and see then with db verify how the database differs from the contract, with the same --db and --config as this command',
        'Once the other command has ended, look at the data that the data transforms of this run change, and correct what one of them has changed twice, if it is not safe to run twice',
        'If the other command stopped with an error, first do what its error says. Only once it has ended, and the schema and the data are as they should be, run the command again',
      ],
    ],
  ])(
    'keeps the stop as the failure, and adds that %s, when it finds that out while it records a migration found done',
    async (_name, { policies, signs }, expected, labels) => {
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
      harness.driver.failUpdateManyWith(new MongoNetworkError('connection dropped'));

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
      expect(failure.nextActions?.map(({ label }) => label)).toEqual(labels);
    },
  );

  it('puts the steps of a stop under the condition that the other command has ended', () => {
    const beside = stopBesideOtherCommand(
      'stopped',
      { nextActions: [{ kind: 'user-choice', label: 'Drop users. Then run the command again' }] },
      {
        ...newApplyProgress(),
        foundAfterStop: {
          of: 'signature',
          why: 'moved',
          nextActions: [{ kind: 'user-choice', label: 'Wait' }],
        },
      },
    );

    expect(beside?.advice.nextActions.map(({ label }) => label)).toEqual([
      'Only once the other command has ended, what its error says is done if it stopped with one, and the schema and the data are as they should be: drop users. Then run the command again',
      'Wait',
    ]);
  });

  describe('names the upgrade instructions for a database 8.0.1 stopped, with a signature,', () => {
    const missing = renameCollection('missing', 'renamed');
    const failureAfter = async (
      migrations: readonly (readonly AnyMongoMigrationOperation[])[],
      collections: readonly string[] = [],
    ) => {
      const { harness } = harnessWithSignature();
      harness.inspectionExecutor.collections = collections.map((name) => ({ name }));
      const ops = harness.deps.prismaCollectionOps;
      await ops.initSignature('app', { storageHash: EMPTY_CONTRACT_HASH, profileHash: 'dest' });
      const result = await runMigrations(harness, migrations);
      const failure = result.assertNotOk();
      expect(failure.code).toBe('MIGRATION.PRECHECK_FAILED');
      return failure;
    };

    it('before what a check says that stops the first of several pending migrations', async () => {
      const failure = await failureAfter([[missing], [unchecked('second')]]);
      expect(failure.why).toMatch(
        /^If db migrate of Prisma 8\.0\.1 stopped on this database, migrations that finished are not recorded, and running them again can delete documents: "mongo-recorded-migrations" in the upgrade instructions \(https:\S+\) covers that case\. /,
      );
    });

    it('also when the run found the migrations before that one done, as 8.0.1 leaves them', async () => {
      const failure = await failureAfter([[renameCollection('old', 'done')], [missing]], ['done']);

      expect(failure.why).toContain('If db migrate of Prisma 8.0.1 stopped on this database');
      expect(failure.nextActions?.[0]).toMatchObject({
        kind: 'open-url',
        label: expect.stringMatching(/^If db migrate of Prisma 8\.0\.1 ever stopped/),
      });
    });

    it.each([
      ['only one migration is pending', [[missing]]],
      [
        'a migration that this run recorded before changed the database',
        [[unchecked('first')], [missing]],
      ],
      [
        'an operation of this run changed the database',
        [[unchecked('first'), missing], [unchecked('second')]],
      ],
    ])('but not when %s', async (_name, migrations) => {
      const failure = await failureAfter(migrations);
      expect(failure.why).not.toContain('8.0.1');
      expect(failure.nextActions).toBeUndefined();
    });
  });

  it.each([
    ['db sign as a choice without a command', DEFAULT_DATABASE_POLICIES, true],
    [
      'no db sign when the policies permit only migrations',
      { ...DEFAULT_DATABASE_POLICIES, change: ['migrate' as const] },
      false,
    ],
  ])(
    'carries steps for a database without a signature that begin with an earlier stop, and %s',
    async (_name, policies, signs) => {
      const { harness } = harnessWithSignature();

      const failure = (
        await runMigrations(harness, [[renameCollection('missing', 'renamed')]], 'app', policies)
      ).assertNotOk();

      expect(failure.nextActions?.map(({ kind }) => kind)).toEqual([
        'open-url',
        'user-choice',
        'user-choice',
        'edit-file',
        'run-command',
        'user-choice',
        'user-choice',
        'open-url',
      ]);
      expect(JSON.stringify(failure.nextActions)).not.toContain('{bin} db');
      expect(failure.nextActions?.some(({ label }) => label.includes('db sign'))).toBe(signs);
      expect(failure.fix).toMatch(/^If a db migrate ever stopped part way on this database/);
    },
  );

  it('begins the steps with an earlier stop for the migration of an extension, too', async () => {
    const { harness } = harnessWithSignature();

    const failure = (
      await runMigrations(harness, [[renameCollection('missing', 'renamed')]], 'audit')
    ).assertNotOk();

    expect(failure.why).toMatch(
      /^Contract space "audit" has no contract signature\. If an earlier/,
    );
    expect(failure.nextActions).toEqual([
      expect.objectContaining({
        kind: 'open-url',
        label: expect.stringMatching(/^If a db migrate ever stopped part way/),
      }),
      expect.objectContaining({ label: expect.stringContaining('adopt it with db sign') }),
      expect.objectContaining({
        label:
          'If no db migrate ever stopped part way on this database, or that stop is corrected as the upgrade instructions say: change the database so that this holds: collection missing exists. Then run the command again. Only a new version of the extension can change its migration',
      }),
    ]);
  });

  it.each([
    {
      state: 'recorded a migration',
      migrations: [[unchecked('first')], [renameCollection('missing', 'renamed')]],
      written: ['c1'],
      why: /The database has a contract signature now\. db sign compares only the schema/,
      step: 'Change the database so that this holds: collection missing exists',
    },
    {
      state: 'changed the database in its first migration',
      migrations: [[unchecked('first'), renameCollection('missing', 'renamed')]],
      written: [],
      why: /^The database has no contract signature yet, and this run has changed it\. db sign compares only the schema/,
      step: 'Only if the ops without a check that this migration has already run, such as a dropCollection, can run again without harm: change the database so that this holds: collection missing exists',
    },
  ])(
    'carries steps without db sign when a check stops a run that began without a signature and $state',
    async ({ migrations, written: expected, why, step }) => {
      const { harness, written } = harnessWithSignature();

      const failure = (await runMigrations(harness, migrations)).assertNotOk();

      expect({ code: failure.code, written }).toEqual({
        code: 'MIGRATION.PRECHECK_FAILED',
        written: expected,
      });
      expect(failure.why).toMatch(why);
      expect(failure.nextActions?.[0]).toEqual({
        kind: 'user-choice',
        label: `${step}. Then run the command again`,
      });
      expect(JSON.stringify(failure.nextActions)).not.toMatch(/db sign|{bin} db/);
    },
  );

  it('reports a connection lost between two operations of the first migration, and a value the BSON library refuses', async () => {
    const stopWith = async (error: Error) => {
      const { harness } = harnessWithSignature();
      const { readSignature } = harness.deps.prismaCollectionOps;
      let reads = 0;
      Object.assign(harness.deps.prismaCollectionOps, {
        readSignature: async (space: string) => {
          reads += 1;
          if (reads === 3) throw error;
          return readSignature(space);
        },
      });
      const result = await runMigrations(harness, [[unchecked('first'), unchecked('second')]]);
      return result.assertNotOk();
    };

    for (const error of [
      new MongoNetworkError('connection dropped'),
      new BSON.BSONError('bad UTF-8'),
    ]) {
      expect(await stopWith(error)).toMatchObject({
        code: 'MIGRATION.EXECUTION_FAILED',
        message: `The apply stopped after operation data_transform.first finished: ${error.message}`,
        cause: error,
      });
    }
  });

  it('records the migrations found done when a callback throws after an operation that changed the database', async () => {
    const { harness, written } = harnessWithSignature();
    const broke = new Error('the progress display broke');

    await expect(
      runMigrations(harness, [[checked('first')], [unchecked('second')]], 'app', undefined, {
        onOperationComplete: ({ id }) => {
          if (id === 'data_transform.second') throw broke;
        },
      }),
    ).rejects.toBe(broke);

    expect(written).toEqual(['c1']);
  });

  describe('when recording the migrations found done stops, too,', () => {
    const stopThenRecord = (
      error: Error,
      stop: Error = new MongoNetworkError('connection dropped'),
    ) => {
      const { harness } = harnessWithSignature();
      Object.assign(harness.deps.prismaCollectionOps, {
        writeLedgerEntries: () => Promise.reject(error),
      });
      harness.driver.failUpdateManyWith(stop);
      return runMigrations(harness, [[checked('first')], [unchecked('second')]]);
    };

    it('adds an error of MongoDB to the stop', async () => {
      const failure = (await stopThenRecord(new MongoNetworkError('no primary'))).assertNotOk();

      expect(failure.message).toBe('Operation data_transform.second failed: connection dropped');
      expect(failure.why).toContain(
        'Recording the migrations found done stopped, too: no primary.',
      );
    });

    it('throws an error that nobody named, together with the stop', async () => {
      const bug = new TypeError('undefined is not a function');

      await expect(stopThenRecord(bug)).rejects.toMatchObject({
        message: expect.stringMatching(/undefined is not a function.*connection dropped/),
        errors: [bug, expect.objectContaining({ message: 'connection dropped' })],
      });
    });

    it('throws it together with a stop that the operation returned as a failure', async () => {
      const bug = new TypeError('undefined is not a function');
      const refused = Object.assign(new Error('Document failed validation'), {
        name: 'MongoServerError',
        code: 121,
      });

      await expect(stopThenRecord(bug, refused)).rejects.toMatchObject({
        message: expect.stringMatching(
          /undefined is not a function.*after it had stopped: Operation data_transform\.second failed/,
        ),
        errors: [bug, expect.objectContaining({ code: 'MIGRATION.EXECUTION_FAILED' })],
      });
    });
  });

  it('names the operation an error stopped, also when it has nothing to add', async () => {
    const { harness } = harnessWithSignature(new MongoNetworkError('connection dropped'));

    const failure = (
      await runMigrations(harness, [[createIndex('users', [{ field: 'n', direction: 1 }])]])
    ).assertNotOk();

    expect(failure.code).toBe('MIGRATION.EXECUTION_FAILED');
    expect(failure.message).toMatch(
      /^Operation index\.users\.create.* failed: connection dropped$/,
    );
  });

  it('names what it skipped when a command of the second run throws', async () => {
    const { harness } = harnessWithSignature(new MongoNetworkError('connection dropped'));

    const failure = (
      await runMigrations(harness, [
        [checked('fill'), createIndex('users', [{ field: 'n', direction: 1 }])],
      ])
    ).assertNotOk();

    expect(failure.why).toContain('This run skipped 1 of the 2 ops of migration "001"');
  });

  it('does not say where the next run starts when the write of its record got no answer', async () => {
    const { harness, written } = harnessWithSignature();
    const ops = harness.deps.prismaCollectionOps;
    const answered = ops.updateSignature;
    Object.assign(ops, {
      updateSignature: async (...args: Parameters<typeof answered>) => {
        await answered(...args);
        throw new MongoNetworkError('connection dropped');
      },
    });

    const failure = (
      await runMigrations(harness, [[unchecked('first')], [unchecked('second')]])
    ).assertNotOk();

    expect(written).toEqual(['c1', 'dest']);
    expect(failure.why).toContain(
      'This run stopped while it recorded migration "002". Whether it is recorded is not known here; migration status shows it.',
    );
    expect(failure.why).not.toContain('the next run starts');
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

  it.each([
    ['with a signature', 'c0', 'app'],
    ['without a signature', null, 'app'],
    ['without a signature, for an extension', null, 'audit'],
  ])(
    'gives no step after the one about an earlier stop without its condition, %s',
    (_name, startedAt, space) => {
      const [first, ...later] =
        unrecordedStop(
          migrationRunnerFailure('MIGRATION.PRECHECK_FAILED', 'stopped'),
          { ...newApplyProgress(), startedAt, migrations: [step('001', 0, 1), step('002', 1, 2)] },
          space,
          undefined,
        )?.advice.nextActions ?? [];

      expect(first?.kind).toBe('open-url');
      expect(later.length).toBeGreaterThan(0);
      for (const { label } of later) {
        expect(label).toMatch(
          /^If (no db migrate ever stopped part way|db migrate of Prisma 8\.0\.1 never stopped) on this database, or that stop is corrected as the upgrade instructions say: [a-z]/,
        );
      }
    },
  );

  it.each([
    [
      'has changed the database',
      true,
      [
        'Wait until the other command has ended, and see then with db verify how the database differs from the contract, with the same --db and --config as this command',
        'Once the other command has ended, look at the data that the data transforms of this run change, and correct what one of them has changed twice, if it is not safe to run twice',
        'If the other command stopped with an error, first do what its error says. Only once it has ended, and the schema and the data are as they should be, run the command again',
      ],
    ],
    [
      'has changed nothing',
      false,
      [
        'Wait until the other command has ended. If the other command stopped with an error, first do what its error says. Then run the command again, which goes on from where that one left the database',
      ],
    ],
  ])(
    'says to wait for the other command in each step when that one moved the signature and this run %s',
    async (_name, operationsChangedDatabase, labels) => {
      const signature = { storageHash: 'c1', profileHash: 'p1', invariants: [] };
      const failure = await signatureMovedSinceRead(
        {
          ...rememberingSignatureOps(),
          readSignature: async () => ({ ...signature, storageHash: 'c2', updatedAt: new Date(0) }),
        },
        {
          space: 'app',
          options: { plan: makePlan([]), destinationContract: makeContract('p1') },
          progress: { ...newApplyProgress(), operationsChangedDatabase },
          signature,
          foundDone: [],
        },
        step('001', 0, 1),
      );

      expect(failure?.nextActions?.map(({ label }) => label)).toEqual(labels);
    },
  );

  it('says to heed the error of the other command when that one moved the signature while this run recorded the policies', async () => {
    const failure = await signatureMovedAfterPolicies(rememberingSignatureOps(), 'app', 'c1');

    expect(failure?.nextActions?.map(({ label }) => label)).toEqual([
      'Wait until the other command has ended, and see then with migration status and db verify where the database is, with the same --db and --config as this command',
      'If the other command stopped with an error, first do what its error says. Only once it has ended, and the database is at the contract you expect, run another command on this database',
    ]);
    expect(failure?.why).not.toContain('db verify');
  });

  it('gives the remedy of the failed check when a run that began without a signature has changed the database', () => {
    const failure = Object.assign(migrationRunnerFailure('MIGRATION.PRECHECK_FAILED', 'stopped'), {
      nextActions: [{ kind: 'edit-file' as const, label: 'Change the index' }],
    });

    expect(
      stopAfterUnsignedStart(
        failure,
        {
          ...newApplyProgress(),
          startedAt: null,
          operationsChangedDatabase: true,
          migrations: [step('001', 0, 1)],
        },
        'app',
      ),
    ).toMatchObject({
      why: expect.stringContaining('db sign compares only'),
      advice: {
        nextActions: [{ label: 'Change the index' }, { kind: 'user-choice' }, { kind: 'open-url' }],
      },
    });
  });

  it.each([
    ['with a signature', 'c0', ['open-url', 'edit-file', 'user-choice', 'user-choice', 'open-url']],
    [
      'without a signature',
      null,
      ['open-url', 'user-choice', 'edit-file', 'user-choice', 'open-url'],
    ],
  ])(
    'puts the steps about an earlier stop before those the failure already has, %s',
    (_name, startedAt, kinds) => {
      const own = { kind: 'edit-file' as const, label: 'Change the index' };
      const failure = Object.assign(
        migrationRunnerFailure('MIGRATION.PRECHECK_FAILED', 'stopped'),
        {
          fix: 'Change the index.',
          nextActions: [own],
        },
      );

      const advice = unrecordedStop(
        failure,
        { ...newApplyProgress(), startedAt, migrations: [step('001', 0, 1), step('002', 1, 2)] },
        'app',
        undefined,
      )?.advice;

      expect(advice?.nextActions.map(({ kind }) => kind)).toEqual(kinds);
      const condition =
        startedAt === null
          ? 'If no db migrate ever stopped part way on this database, or that stop is corrected as the upgrade instructions say: '
          : 'If db migrate of Prisma 8.0.1 never stopped on this database, or that stop is corrected as the upgrade instructions say: ';
      const [first, ...later] = advice?.nextActions ?? [];
      expect(first?.label).not.toContain(condition);
      for (const { label } of later) expect(label.startsWith(condition)).toBe(true);
      expect(later).toContainEqual({ ...own, label: `${condition}change the index` });
      expect(advice?.fix).toContain(`${condition}change the index.`);
    },
  );

  it('names a collection whose validator only warned at first and refuses writes after a later change of the action', () => {
    const validator = { $jsonSchema: { bsonType: 'object' } };
    const text = recordedMigrationsText(
      {
        ...newApplyProgress(),
        operations: [
          collMod('users', { validator, validationAction: 'warn' }),
          collMod('users', { validationAction: 'error' }),
          collMod('orders', { validator, validationAction: 'warn' }),
          collMod('orders', { validator }),
          collMod('items', { validator }),
          collMod('items', { validationAction: 'warn' }),
        ],
        finished: 6,
        startedAt: 'c0',
        migrations: [step('001', 0, 6), step('002', 6, 6)],
        current: 1,
        recorded: [step('001', 0, 6)],
      },
      'app',
      undefined,
    );

    expect(text).toContain('MongoDB now refuses writes to collection users that do not fit');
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
