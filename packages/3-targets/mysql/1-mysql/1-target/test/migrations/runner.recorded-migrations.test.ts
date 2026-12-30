import type {
  SqlControlFamilyInstance,
  SqlMigrationPlanOperation,
} from '@internal/family-sql/control';
import { createMigrationPlan } from '@internal/family-sql/test';
import {
  type DatabasePolicies,
  storedDatabasePolicies,
} from '@internal/framework-components/control';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import type { SqlControlDriverInstance } from '@internal/sql-contract/types';
import { structuredError } from '@internal/utils/structured-error';
import { describe, expect, it } from 'vitest';
import type { MysqlPlanTargetDetails } from '../../src/core/migrations/planner-target-details';
import { createMysqlMigrationRunner } from '../../src/core/migrations/runner';

type Op = SqlMigrationPlanOperation<MysqlPlanTargetDetails>;
type Migration = readonly [name: string, ...operations: Op[]];

const DATA_LOSS = {
  dataLoss: 'data-loss-permitted',
  accessWidening: 'access-widening-permitted',
} as const;
const MIGRATE_ONLY: DatabasePolicies = { change: ['migrate'], dataProtection: DATA_LOSS };
const MIGRATE_OR_RECONCILE: DatabasePolicies = {
  change: ['migrate', 'reconcile'],
  dataProtection: DATA_LOSS,
};

/** An operation that runs `sql`, before which `needs` and after which `leaves` has to hold. */
function op(
  id: string,
  sql: string,
  checks: { readonly needs?: string; readonly leaves?: string } = {},
  operationClass: Op['operationClass'] = 'additive',
): Op {
  const step = (check: string | undefined) =>
    check === undefined ? [] : [{ description: check, sql: check }];
  return {
    id,
    label: id,
    operationClass,
    target: { id: 'mysql', details: { objectType: 'table', name: id } },
    precheck: step(checks.needs),
    execute: [{ description: sql, sql }],
    postcheck: step(checks.leaves),
  };
}

const make = (name: string) =>
  op(`make.${name}`, `make ${name}`, { needs: `lacks ${name}`, leaves: `has ${name}` });
const drop = (name: string) =>
  op(`drop.${name}`, `drop ${name}`, { leaves: `lacks ${name}` }, 'destructive');
/** Fails with the server's error number `errno`. */
const fail = (errno: number) => op('stop', `fail ${errno}`, { leaves: 'has never' });
const duplicateRow = fail(1062);
const missingColumn = fail(1072);
/** Only checks, as `migration plan` writes for rows of a variant that it can't move. */
const onlyChecks: Op = { ...op('checks', '', { needs: 'lacks never' }), execute: [] };
const failedCheck = op('stop', 'make never', { needs: 'has never', leaves: 'has never' });

interface Setup {
  /** The contract the database is signed with; `null` for no signature. */
  readonly signedAt?: string | null;
  readonly tables?: readonly string[];
  readonly migrations: readonly Migration[];
  readonly policies?: DatabasePolicies;
  readonly space?: string;
  readonly failOnce?: (sql: string) => boolean;
  /** The statement at which the connection is lost for good. */
  readonly lostAt?: string;
  readonly error?: Error;
  /** The contract the first migration starts from, when it is not the one the database is signed with. */
  readonly plannedFrom?: string;
}

/** Runs `migrations` on a database that is the set of its tables, and returns the failure, what is recorded, and the statements that changed the tables. */
async function run({
  signedAt = 'start',
  tables = [],
  migrations,
  policies,
  space = 'app',
  failOnce,
  lostAt,
  error = new Error('connection lost'),
  plannedFrom,
}: Setup) {
  const has = new Set(tables);
  const ran: string[] = [];
  let signature = signedAt;
  let ledger: string[] = [];
  let before: { signature: string | null; ledger: string[] } | undefined;
  let failed = false;
  let lost = false;
  const answer = (sql: string) => {
    const [verb, name = ''] = sql.split(' ');
    switch (verb) {
      case 'has':
        return has.has(name);
      case 'lacks':
        return !has.has(name);
      case 'make':
        ran.push(sql);
        has.add(name);
        return true;
      case 'drop':
        ran.push(sql);
        has.delete(name);
        return true;
      case 'START':
        before = { signature, ledger };
        return true;
      case 'ROLLBACK':
        if (before !== undefined) ({ signature, ledger } = before);
        return true;
      case 'fail':
        throw Object.assign(new Error('The server refused it'), { errno: Number(name) });
      default:
        return true;
    }
  };
  const driver = {
    familyId: 'sql',
    targetId: 'mysql',
    async query(sql: string) {
      if (sql.startsWith('SELECT GET_LOCK')) return { rows: [{ acquired: '1' }] };
      if (sql.startsWith('SELECT VERSION()')) return { rows: [{ version: '8.4.3' }] };
      if (sql === lostAt) lost = true;
      if (lost) throw new Error('connection lost');
      if (!failed && failOnce?.(sql) === true) {
        failed = true;
        throw error;
      }
      return { rows: [{ result: answer(sql) ? '1' : '0' }] };
    },
    async close() {},
  } as unknown as SqlControlDriverInstance<'mysql'>;
  const sign = async ({ destination }: { destination: { storageHash: string } }) => {
    signature = destination.storageHash;
    return true;
  };
  const family = {
    signatureLocation: 'prisma_signatures',
    readSignature: async () =>
      signature === null ? null : { storageHash: signature, profileHash: 'p', invariants: [] },
    readDatabaseConfig: async () => ({
      policies: policies === undefined ? undefined : storedDatabasePolicies(policies),
    }),
    introspect: async () => ({}),
    verifySchema: () => ({ ok: true }),
    initSignature: sign,
    updateSignature: sign,
    writeLedgerEntry: async ({ entry }: { entry: { migrationName: string } }) => {
      ledger = [...ledger, entry.migrationName];
    },
  } as unknown as SqlControlFamilyInstance;
  const after = (index: number) => (index === migrations.length ? 'end' : `after-${index}`);
  const plan = createMigrationPlan<MysqlPlanTargetDetails>({
    targetId: 'mysql',
    spaceId: space,
    origin: signedAt === null || plannedFrom !== undefined ? null : { storageHash: signedAt },
    destination: { storageHash: 'end' },
    operations: migrations.flatMap(([, ...operations]) => operations),
    providedInvariants: [],
  });
  const result = await createMysqlMigrationRunner(family).execute({
    driver,
    perSpaceOptions: [
      {
        space,
        plan,
        driver,
        destinationContract: {
          storage: { storageHash: 'end', namespaces: {} },
          requiredCapabilities: [],
        } as never,
        policy: { allowedOperationClasses: ['additive', 'destructive', 'data'] },
        frameworkComponents: [],
        migrationEdges: migrations.map(
          ([dirName, ...operations], index) =>
            ({
              dirName,
              migrationHash: dirName,
              from: index === 0 ? (plannedFrom ?? signedAt ?? '') : after(index),
              to: after(index + 1),
              operationCount: operations.length,
            }) as never,
        ),
      },
    ],
    ...(policies === undefined ? {} : { expectedDatabasePolicies: policies }),
  });
  const { why, fix, nextActions } = result.ok ? {} : result.failure;
  return {
    why,
    fix,
    steps: nextActions?.map(({ label }) => label),
    databaseUnchanged: result.ok ? undefined : result.failure.meta.databaseUnchanged,
    signature,
    ledger,
    ran,
  };
}

const RECORDED_AT_START =
  'The database is recorded at contract start, so the next run starts at migration';
const SIGN_SKIPS_DATA =
  'db sign compares only the schema, so it can record data changes that have not run.';

describe('the MySQL runner, stopped in a later migration', () => {
  it('has recorded the ones before, says so, and leaves the steps to the command line', async () => {
    expect(
      await run({
        migrations: [
          ['one', make('a')],
          ['two', drop('a')],
          ['three', duplicateRow],
        ],
      }),
    ).toEqual({
      why: 'The server refused it. Migrations "one" and "two" are recorded, so the next run starts at migration "three". The operations that ran before the failure stay applied.',
      fix: undefined,
      steps: undefined,
      databaseUnchanged: false,
      signature: 'after-2',
      ledger: ['one', 'two'],
      ran: ['make a', 'drop a'],
    });
  });

  it('does not say whether a migration is recorded when its commit got no answer', async () => {
    const { why } = await run({
      migrations: [
        ['one', make('a')],
        ['two', make('b')],
      ],
      failOnce: (sql) => sql === 'COMMIT',
    });
    expect(why).toBe(
      'Whether migration "one" is recorded is not known here; migration status shows it. The operations that ran before the failure stay applied.',
    );
  });

  it('says so in an error that keeps its own code, such as one of the driver', async () => {
    const lost = structuredError('DRIVER.CONNECTION_LOST', 'Connection lost', {
      why: 'The server closed it.',
    });
    await expect(
      run({
        migrations: [
          ['one', make('a')],
          ['two', make('b')],
        ],
        failOnce: (sql) => sql === 'has b',
        error: lost,
      }),
    ).rejects.toMatchObject({
      code: 'DRIVER.CONNECTION_LOST',
      why: 'The server closed it. Migration "one" is recorded, so the next run starts at migration "two".',
    });
  });

  it('gives steps that do not offer db sign when the database had no signature, which it has now', async () => {
    const stopped = await run({
      signedAt: null,
      migrations: [
        ['one', make('a')],
        ['two', failedCheck],
      ],
    });
    expect(stopped.why).toContain(
      `Migration "one" is recorded, so the next run starts at migration "two". The database has a contract signature now. ${SIGN_SKIPS_DATA}`,
    );
    expect(stopped.steps?.join(' ')).not.toContain('db sign');
    expect(stopped.steps).toHaveLength(2);
    expect(stopped.fix).toContain(`${stopped.steps?.[0]}. ${stopped.steps?.[1]}: https://`);
  });

  it('does not offer db sign either when only the first migration has changed the database', async () => {
    const stopped = await run({
      signedAt: null,
      migrations: [['one', make('a'), failedCheck]],
    });
    expect(stopped.why).toContain(
      `The database has no contract signature yet, and this run has changed it. ${SIGN_SKIPS_DATA}`,
    );
    expect(stopped.steps?.join(' ')).not.toContain('db sign');
  });
});

describe('the MySQL runner, given a plan made before another command changed the database', () => {
  it('refuses it before anything runs, and says to run the command again', async () => {
    expect(
      await run({ signedAt: 'elsewhere', plannedFrom: '', migrations: [['one', make('a')]] }),
    ).toMatchObject({
      why: 'Another command changed this database after this one had planned what to do. The failed apply changed nothing.',
      steps: ['Run the command again: it then plans from where the database is now'],
      signature: 'elsewhere',
      ran: [],
    });
  });

  it('takes a signature at the empty contract for none', async () => {
    expect(
      await run({
        signedAt: EMPTY_CONTRACT_HASH,
        plannedFrom: '',
        migrations: [['one', make('a')]],
      }),
    ).toMatchObject({ signature: 'end', ran: ['make a'] });
  });
});

describe('the MySQL runner, stopped after an operation that the next run would repeat', () => {
  it.each([
    ['a drop whose name is in use again', drop('a'), make('a')],
    ['a change of rows without a check', op('fill', 'make filled', {}, 'data'), make('b')],
  ])('warns of %s', async (_name, repeated, next) => {
    const { why, steps } = await run({
      tables: ['a'],
      migrations: [['one', repeated, next, duplicateRow]],
    });
    expect(why).toContain(
      `The next run repeats operation "${repeated.id}" of migration "one", because no check shows that it has finished. That can delete or change rows that are there now.`,
    );
    expect(steps).toEqual([
      expect.stringMatching(/^Before you run the command again, look at what operation/),
    ]);
  });

  it('names what it could not check when the connection is lost, and what has no check at all', async () => {
    const { why, steps } = await run({
      tables: ['a'],
      migrations: [
        [
          'one',
          drop('a'),
          op('plain', 'make c'),
          make('a'),
          op('index', 'make i', { leaves: 'has i' }),
        ],
      ],
      lostAt: 'make i',
    });
    expect(why).toContain(
      'The next run repeats operation "plain" of migration "one", because no check shows that it has finished. Whether it repeats operation "drop.a" too is not known, because the check could not be asked.',
    );
    expect(steps).toEqual([
      expect.stringContaining('operations "plain" and "drop.a" of migration "one"'),
    ]);
  });

  it('says the same in an error that keeps its own code', async () => {
    const lost = structuredError('DRIVER.CONNECTION_LOST', 'Connection lost', {
      fix: 'Reconnect.',
    });
    await expect(
      run({
        tables: ['a'],
        migrations: [['one', drop('a'), make('a'), make('b')]],
        failOnce: (sql) => sql === 'has b',
        error: lost,
      }),
    ).rejects.toMatchObject({
      why: expect.stringContaining('The next run repeats operation "drop.a"'),
      fix: expect.stringMatching(/^Before you run the command again.*Reconnect\.$/),
      nextActions: [{ kind: 'user-choice' }],
    });
  });

  it('names the operation that stopped after one of its statements ran', async () => {
    const half: Op = {
      ...op('two-updates', 'make x', { leaves: 'has never' }),
      execute: [
        { description: 'first', sql: 'make x' },
        { description: 'second', sql: 'fail 1062' },
      ],
    };
    const { why, steps } = await run({ migrations: [['one', half]] });
    expect(why).toContain(
      'Operation "two-updates" of migration "one" stopped after a part of it had run, or may have run, and the next run begins it anew.',
    );
    expect(steps).toHaveLength(1);
  });

  it('says nothing of an operation that only checks, and still asks about an earlier stop', async () => {
    const { why, steps } = await run({
      migrations: [
        ['one', onlyChecks, failedCheck],
        ['two', make('b')],
      ],
    });
    expect(why).not.toContain('repeats operation');
    expect(steps?.[0]).toMatch(/^If db migrate of Prisma 8.0.1 ever stopped/);
  });

  it('asks to look at migration status first when it is not known whether the migration is recorded', async () => {
    const { why, steps } = await run({
      tables: ['a'],
      migrations: [
        ['one', drop('a'), make('a')],
        ['two', make('b')],
      ],
      failOnce: (sql) => sql === 'COMMIT',
    });
    expect(why).toContain(
      'Whether migration "one" is recorded is not known here; migration status shows it. Only if it is still pending: The next run repeats operation "drop.a"',
    );
    expect(steps).toEqual([
      expect.stringMatching(
        /^Look at migration status first, with the same --db and --config as this command\. If migration "one" is no longer pending, change nothing and run the command again\. Only if it is still pending: before you run/,
      ),
    ]);
  });

  it('says nothing of a drop whose name stays free, nor of an operation whose check holds', async () => {
    const { why, steps } = await run({
      tables: ['a'],
      migrations: [['one', drop('a'), make('c'), duplicateRow]],
    });
    expect(why).toBe(
      `The server refused it. ${RECORDED_AT_START} "one" again. The operations that ran before the failure stay applied.`,
    );
    expect(steps).toBeUndefined();
  });
});

describe('the MySQL runner, stopped by the schema before anything changed', () => {
  it.each([
    ['a check', failedCheck],
    ['a statement that names a missing column', missingColumn],
  ])(
    'asks about an earlier stop first when %s stops the first of several migrations',
    async (_name, stopping) => {
      const { why, steps, signature } = await run({
        migrations: [
          ['one', stopping],
          ['two', make('b')],
        ],
      });
      expect(why).toContain('If db migrate of Prisma 8.0.1 stopped on this database');
      expect(steps).toEqual([
        'If db migrate of Prisma 8.0.1 ever stopped on this database, first follow "mysql-recorded-migrations" in the upgrade instructions, and run no other Prisma command that changes the database',
        'If db migrate of Prisma 8.0.1 never stopped on this database: see with db verify how the database differs from the contract, with the same --db and --config as this command. Change the database, or migration "one" if no database has applied it, so that they agree, and run the command again',
        'If db migrate of Prisma 8.0.1 never stopped on this database and migration "one" is wrong and a database has applied it, leave its files as they are, and go around it with a new migration',
      ]);
      expect(signature).toBe('start');
    },
  );

  it.each([
    ['the only migration is pending', { migrations: [['one', failedCheck]] }],
    [
      'the rows are the cause',
      {
        migrations: [
          ['one', duplicateRow],
          ['two', make('b')],
        ],
      },
    ],
  ] satisfies [string, Setup][])('does not ask when %s', async (_name, setup) => {
    expect((await run(setup)).steps).toBeUndefined();
  });

  it.each([
    ['a check', failedCheck],
    ['a statement', missingColumn],
  ])(
    'asks also when it found the first migration done and recorded it, and %s stops the second',
    async (_name, stopping) => {
      const { why, steps, ledger, ran } = await run({
        tables: ['a'],
        migrations: [
          ['one', make('a')],
          ['two', stopping],
        ],
      });
      expect({ ledger, ran }).toEqual({ ledger: ['one'], ran: [] });
      expect(why).toContain('If db migrate of Prisma 8.0.1 stopped on this database');
      expect(steps?.[0]).toMatch(/^If db migrate of Prisma 8.0.1 ever stopped/);
    },
  );

  it('offers db sign on a database without a signature only after the question, and leaves it unsigned', async () => {
    const stopped = await run({
      signedAt: null,
      tables: ['a'],
      migrations: [
        ['one', make('a')],
        ['two', failedCheck],
      ],
      policies: MIGRATE_OR_RECONCILE,
    });
    expect(stopped).toMatchObject({ signature: null, ledger: [], ran: [] });
    expect(stopped.steps?.slice(0, 2)).toEqual([
      expect.stringMatching(/^If a db migrate ever stopped part way on this database, first/),
      'If no db migrate ever stopped part way on this database, it was set up another way, and already matches the contract, adopt it with db sign, with the same --db and --config as this command',
    ]);
  });

  it('does not offer db sign when the database permits only migrations', async () => {
    const { why, steps } = await run({
      signedAt: null,
      migrations: [['one', failedCheck]],
      policies: MIGRATE_ONLY,
    });
    expect(`${why} ${steps?.join(' ')}`).not.toContain('db sign');
  });

  it('does not tell the user to change a migration of an extension', async () => {
    const { steps } = await run({
      space: 'audit',
      migrations: [
        ['one', failedCheck],
        ['two', make('b')],
      ],
    });
    expect(steps?.at(-1)).toContain(
      'Change the database so that it fits migration "one", which belongs to an extension',
    );
  });
});

describe('the MySQL runner, about to change a database without a signature', () => {
  const statements = async (lostAt: string) => {
    const { signature, ledger, databaseUnchanged } = await run({
      signedAt: null,
      tables: ['a'],
      migrations: [
        ['one', make('a')],
        ['two', make('b')],
      ],
      lostAt,
    });
    return { signature, ledger, databaseUnchanged };
  };

  it('has recorded what it found done before the first statement runs, so a run that dies there leaves it recorded', async () => {
    expect(await statements('make b')).toEqual({
      signature: 'after-1',
      ledger: ['one'],
      databaseUnchanged: false,
    });
  });

  it('has recorded nothing after an operation that only checks', async () => {
    const { signature, ledger } = await run({
      signedAt: null,
      tables: ['a'],
      migrations: [
        ['one', make('a'), onlyChecks],
        ['two', failedCheck],
      ],
    });
    expect({ signature, ledger }).toEqual({ signature: null, ledger: [] });
  });

  it('has recorded nothing while it only checks', async () => {
    expect(await statements('lacks b')).toEqual({
      signature: null,
      ledger: [],
      databaseUnchanged: true,
    });
  });
});

describe('the MySQL runner, when a statement gets no answer from the server', () => {
  it.each([
    ['a lost connection', new Error('socket closed'), false],
    ['an error number of the driver', Object.assign(new Error('closed'), { errno: 45009 }), false],
    ['a reset connection', Object.assign(new Error('reset'), { errno: -104 }), false],
    ['an answer of the server', Object.assign(new Error('refused'), { errno: 1064 }), true],
  ])('says after %s whether the database is unchanged', async (_name, error, unchanged) => {
    const { databaseUnchanged } = await run({
      migrations: [['one', make('a')]],
      failOnce: (sql) => sql === 'make a',
      error,
    });
    expect(databaseUnchanged).toBe(unchanged);
  });
});

describe("the MySQL runner, applying the _prisma space's migrations", () => {
  it('records each one, also one it found done, so the next run starts at the one that stopped', async () => {
    const { signature, ledger } = await run({
      space: '_prisma',
      signedAt: null,
      tables: ['a'],
      migrations: [
        ['one', make('a')],
        ['two', duplicateRow],
      ],
    });
    expect({ signature, ledger }).toEqual({ signature: 'after-1', ledger: ['one'] });
  });
});
