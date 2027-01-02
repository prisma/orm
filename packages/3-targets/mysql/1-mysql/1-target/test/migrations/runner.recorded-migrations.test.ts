import type {
  SqlControlFamilyInstance,
  SqlMigrationPlanOperation,
} from '@internal/family-sql/control';
import { createMigrationPlan } from '@internal/family-sql/test';
import { DEFAULT_DATABASE_POLICIES } from '@internal/framework-components/control';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import type { SqlControlDriverInstance } from '@internal/sql-contract/types';
import { structuredError } from '@internal/utils/structured-error';
import { describe, expect, it } from 'vitest';
import type { MysqlPlanTargetDetails } from '../../src/core/migrations/planner-target-details';
import { createMysqlMigrationRunner } from '../../src/core/migrations/runner';

type Op = SqlMigrationPlanOperation<MysqlPlanTargetDetails>;
type Migration = readonly [name: string, ...operations: Op[]];

/** An operation that runs `sql`, before which `needs` and after which `leaves` has to hold. */
function op(id: string, sql: string, needs: readonly string[], leaves: readonly string[]): Op {
  const steps = (texts: readonly string[]) =>
    texts.map((text) => ({ description: text, sql: text }));
  return {
    id,
    label: id,
    operationClass: 'additive',
    target: { id: 'mysql', details: { objectType: 'table', name: id } },
    precheck: steps(needs),
    execute: sql === '' ? [] : steps([sql]),
    postcheck: steps(leaves),
  };
}

const make = (name: string) =>
  op(`make.${name}`, `make ${name}`, [`lacks ${name}`], [`has ${name}`]);
const drop = (name: string) => op(`drop.${name}`, `drop ${name}`, [], [`lacks ${name}`]);
const refused = op('refused', 'refuse', [], ['has never']);
const failedCheck = op('unmet', 'make never', ['has never'], ['has never']);
const onlyChecks = op('checks', '', ['lacks never'], []);

const lost = () => Object.assign(new Error('Connection lost'), { code: 'ECONNRESET' });

interface Setup {
  /** The contract the database is signed with; `null` for no signature. */
  readonly signedAt?: string | null;
  /** The contract the run was planned from, when the database has been signed since. */
  readonly plannedFrom?: string | null;
  readonly tables?: readonly string[];
  readonly migrations: readonly Migration[];
  readonly space?: string;
  /** The error that a statement or a write of a record, such as `ledger two`, ends with. */
  readonly failAt?: Readonly<Record<string, Error>>;
  /** The contract another command signs the database with while this migration is written to the ledger. */
  readonly movedAt?: Readonly<Record<string, string>>;
  readonly verifies?: boolean;
  readonly withPolicies?: boolean;
}

/** Runs `migrations` on a database that is the set of its tables. Contract `c1` is where the first migration ends, and `end` is where the last one does. */
async function run({
  signedAt = 'c0',
  plannedFrom = signedAt,
  tables = [],
  migrations,
  space = 'app',
  failAt = {},
  movedAt = {},
  verifies = true,
  withPolicies = false,
}: Setup) {
  const has = new Set(tables);
  const ran: string[] = [];
  const transactions: string[] = [];
  const signedWithPolicies: string[] = [];
  let committed: { signature: string | null; ledger: readonly string[] } = {
    signature: signedAt,
    ledger: [],
  };
  let written = committed;
  const reach = (event: string) => {
    const error = failAt[event];
    if (error !== undefined) throw error;
  };
  const answer = (sql: string): boolean => {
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
      case 'refuse':
        throw new Error('The server refused it');
      case 'START':
      case 'COMMIT':
        committed = written;
        transactions.push(verb);
        return true;
      case 'ROLLBACK':
        written = committed;
        transactions.push(verb);
        return true;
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
      reach(sql);
      return { rows: [{ result: answer(sql) ? '1' : '0' }] };
    },
    async close() {},
  } as unknown as SqlControlDriverInstance<'mysql'>;
  const sign = (destination: { storageHash: string; databasePolicies?: unknown }) => {
    reach(`sign ${destination.storageHash}`);
    written = { ...written, signature: destination.storageHash };
    if (destination.databasePolicies !== undefined) {
      signedWithPolicies.push(destination.storageHash);
    }
  };
  const family = {
    signatureLocation: 'prisma_signatures',
    readSignature: async () =>
      written.signature === null
        ? null
        : { storageHash: written.signature, profileHash: 'p', invariants: [] },
    introspect: async () => ({}),
    verifySchema: () =>
      verifies ? { ok: true } : { ok: false, summary: 'It differs', schema: { issues: [] } },
    initSignature: async ({ destination }: { destination: { storageHash: string } }) =>
      sign(destination),
    updateSignature: async (options: {
      expectedFrom: string;
      destination: { storageHash: string };
    }) => {
      if (written.signature !== options.expectedFrom) return false;
      sign(options.destination);
      return true;
    },
    writeLedgerEntry: async ({ entry }: { entry: { migrationName: string } }) => {
      reach(`ledger ${entry.migrationName}`);
      written = { ...written, ledger: [...written.ledger, entry.migrationName] };
      const moved = movedAt[entry.migrationName];
      if (moved !== undefined) {
        committed = { ...committed, signature: moved };
        written = { ...written, signature: moved };
      }
    },
  } as unknown as SqlControlFamilyInstance;
  const contractAfter = (index: number) => (index === migrations.length ? 'end' : `c${index}`);
  const outcome = async () => {
    const result = await createMysqlMigrationRunner(family).execute({
      driver,
      perSpaceOptions: [
        {
          space,
          plan: createMigrationPlan<MysqlPlanTargetDetails>({
            targetId: 'mysql',
            spaceId: space,
            origin: plannedFrom === null ? null : { storageHash: plannedFrom },
            destination: { storageHash: 'end' },
            operations: migrations.flatMap(([, ...operations]) => operations),
            providedInvariants: [],
          }),
          driver,
          destinationContract: {
            storage: { storageHash: 'end', namespaces: {} },
            requiredCapabilities: [],
          } as never,
          policy: { allowedOperationClasses: ['additive'] },
          frameworkComponents: [],
          ...(withPolicies ? { databasePolicies: DEFAULT_DATABASE_POLICIES } : {}),
          migrationEdges: migrations.map(([dirName, ...operations], index) => ({
            dirName,
            migrationHash: dirName,
            from: index === 0 ? (plannedFrom ?? '') : contractAfter(index),
            to: contractAfter(index + 1),
            operationCount: operations.length,
          })),
        },
      ],
    });
    return result.ok ? undefined : result.failure;
  };
  let failure: Awaited<ReturnType<typeof outcome>>;
  let thrown: unknown;
  try {
    failure = await outcome();
  } catch (error) {
    thrown = error;
  }
  return { failure, thrown, ...committed, ran, transactions, signedWithPolicies };
}

describe('the MySQL runner, with several migrations in one run', () => {
  it('records each one before the next begins, and writes policies only with the last', async () => {
    expect(
      await run({
        withPolicies: true,
        migrations: [
          ['one', make('a')],
          ['two', drop('a')],
          ['three', make('a')],
        ],
      }),
    ).toEqual({
      failure: undefined,
      thrown: undefined,
      signature: 'end',
      ledger: ['one', 'two', 'three'],
      ran: ['make a', 'drop a', 'make a'],
      transactions: ['START', 'COMMIT', 'START', 'COMMIT', 'START', 'COMMIT'],
      signedWithPolicies: ['end'],
    });
  });

  it('leaves the finished ones recorded when a later one fails, and says where the next run starts', async () => {
    const stopped = await run({
      migrations: [
        ['one', make('a')],
        ['two', drop('a')],
        ['three', refused],
      ],
    });

    expect(stopped).toMatchObject({ signature: 'c2', ledger: ['one', 'two'] });
    expect(stopped.failure).toMatchObject({
      code: 'MIGRATION.EXECUTION_FAILED',
      why: 'The server refused it. Migrations "one" and "two" finished and are recorded, so the next run starts at migration "three". The operations that ran before the failure stay applied.',
      meta: { databaseUnchanged: false },
    });
    expect(stopped.failure?.stack).toContain('runSteps');
  });

  it('leaves the ones before the last recorded when the schema differs at the end', async () => {
    const stopped = await run({
      verifies: false,
      migrations: [
        ['one', make('a')],
        ['two', make('b')],
      ],
    });

    expect(stopped).toMatchObject({
      failure: { code: 'MIGRATION.SCHEMA_VERIFY_FAILED' },
      signature: 'c1',
      ledger: ['one'],
    });
  });

  it('says nothing of recorded migrations when the first one fails', async () => {
    const { failure, signature } = await run({ migrations: [['one', make('a'), refused]] });

    expect(signature).toBe('c0');
    expect(failure?.why).toBe(
      'The server refused it. The operations that ran before the failure stay applied.',
    );
  });

  it('says it in an error that keeps its own code, too', async () => {
    const { thrown } = await run({
      failAt: { 'has b': structuredError('DRIVER.CONNECTION_LOST', 'Lost', { why: 'It closed' }) },
      migrations: [
        ['one', make('a')],
        ['two', make('b')],
      ],
    });

    expect(thrown).toMatchObject({
      code: 'DRIVER.CONNECTION_LOST',
      why: 'It closed. Migration "one" finished and is recorded, so the next run starts at migration "two".',
    });
  });
});

describe('the MySQL runner, when a migration can not be recorded', () => {
  const migrations: Migration[] = [
    ['one', make('a')],
    ['two', make('b')],
    ['three', make('c')],
  ];

  it('takes the ledger entry back when another command has moved the signature', async () => {
    const stopped = await run({ migrations, movedAt: { two: 'elsewhere' } });

    expect(stopped).toMatchObject({
      failure: {
        code: 'MIGRATION.CONCURRENT_CHANGE',
        meta: { expectedStorageHash: 'c1', foundStorageHash: 'elsewhere' },
      },
      ledger: ['one'],
      ran: ['make a', 'make b'],
      transactions: ['START', 'COMMIT', 'START', 'ROLLBACK'],
    });
    expect(stopped.failure?.why).not.toContain('the next run starts');
  });

  it.each(['ledger two', 'sign c2'])('takes back what it wrote when %s fails', async (event) => {
    const stopped = await run({ migrations, failAt: { [event]: lost() } });

    expect(stopped).toMatchObject({
      signature: 'c1',
      ledger: ['one'],
      transactions: ['START', 'COMMIT', 'START', 'ROLLBACK'],
    });
    expect(stopped.failure?.why).toContain(
      'Migration "one" finished and is recorded. Migration "two" could not be recorded, so the next run starts at migration "two" again.',
    );
  });

  it('says that it may be recorded or not only when the commit fails', async () => {
    const stopped = await run({ migrations, failAt: { COMMIT: lost() } });

    expect(stopped.failure?.why).toContain(
      'The write that records migration "one" failed, so it may be recorded or not.',
    );
    expect(stopped.failure?.why).not.toContain('migration status');
    expect(stopped.failure?.why).not.toContain('the next run starts');
    expect(stopped.failure?.meta.databaseUnchanged).toBe(false);
  });
});

describe('the MySQL runner, on a database without a signature', () => {
  it('leaves it unsigned when a check fails before anything ran, since it may be ahead of its migrations', async () => {
    const stopped = await run({
      signedAt: null,
      tables: ['a'],
      migrations: [
        ['one', make('a')],
        ['two', onlyChecks, failedCheck],
      ],
    });

    expect(stopped).toMatchObject({ signature: null, ledger: [], transactions: [] });
    expect(stopped.failure).toMatchObject({
      code: 'MIGRATION.PRECHECK_FAILED',
      meta: { failedCheck: { operationId: 'unmet' }, databaseUnchanged: true },
    });
  });

  it('records what it found done before the first statement runs', async () => {
    const stopped = await run({
      signedAt: null,
      tables: ['a', 'b'],
      migrations: [
        ['one', make('a')],
        ['two', make('b')],
        ['three', refused],
      ],
    });

    expect(stopped).toMatchObject({
      signature: 'c2',
      ledger: ['one', 'two'],
      transactions: ['START', 'COMMIT'],
    });
  });

  it('records all of them at the end when nothing has to run', async () => {
    expect(
      await run({
        signedAt: null,
        tables: ['a', 'b'],
        migrations: [
          ['one', make('a')],
          ['two', make('b')],
        ],
      }),
    ).toMatchObject({ failure: undefined, signature: 'end', ledger: ['one', 'two'], ran: [] });
  });

  it('signs the database after the first migration and reports the check that failed in the second', async () => {
    const { failure, signature } = await run({
      signedAt: null,
      migrations: [
        ['one', make('a')],
        ['two', failedCheck],
      ],
    });

    expect(failure).toMatchObject({
      code: 'MIGRATION.PRECHECK_FAILED',
      meta: { failedCheck: { operationId: 'unmet' }, databaseUnchanged: false },
    });
    expect(signature).toBe('c1');
    expect(failure?.stack).toContain('runChecks');
  });

  it("signs Prisma's own tables after each migration, also one it found done", async () => {
    expect(
      await run({
        space: '_prisma',
        signedAt: null,
        tables: ['a'],
        migrations: [
          ['one', make('a')],
          ['two', failedCheck],
        ],
      }),
    ).toMatchObject({ signature: 'c1', ledger: ['one'] });
  });
});

describe('the MySQL runner, given a run that was planned while the database had no signature', () => {
  const late = {
    signedAt: 'c2',
    plannedFrom: null,
    tables: ['a'],
    migrations: [
      ['one', make('a')],
      ['two', refused],
      ['three', make('b')],
    ],
  } satisfies Setup;

  it('refuses it once the database has one, before anything runs', async () => {
    const stopped = await run(late);

    expect(stopped).toMatchObject({ signature: 'c2', ledger: [], ran: [], transactions: [] });
    expect(stopped.failure).toMatchObject({
      code: 'MIGRATION.CONCURRENT_CHANGE',
      message: 'Migration "one" starts at the empty contract, but the database is at contract c2.',
      meta: {
        reason: 'storageHash',
        spaceId: 'app',
        expectedStorageHash: null,
        foundStorageHash: 'c2',
        destinationStorageHash: 'end',
        databaseUnchanged: true,
      },
    });
  });

  it("answers for Prisma's own tables with the code on which the command plans again", async () => {
    expect((await run({ ...late, space: '_prisma' })).failure).toMatchObject({
      code: 'MIGRATION.SIGNATURE_ORIGIN_MISMATCH',
      meta: { signature: { storageHash: 'c2' }, expectedOriginStorageHash: null },
    });
  });

  it('takes a signature at the empty contract for none', async () => {
    expect(
      await run({
        signedAt: EMPTY_CONTRACT_HASH,
        plannedFrom: null,
        migrations: [['one', make('a')]],
      }),
    ).toMatchObject({ failure: undefined, signature: 'end' });
  });

  it('runs the plan of db init or db update, which starts from the live schema and has no folder', async () => {
    expect(
      await run({ signedAt: 'c2', plannedFrom: null, migrations: [['', make('a')]] }),
    ).toMatchObject({ failure: undefined, signature: 'end' });
  });
});
