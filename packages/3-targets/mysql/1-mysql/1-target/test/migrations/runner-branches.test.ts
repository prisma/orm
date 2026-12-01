import type { ContractSignatureRecord } from '@internal/contract/types';
import type {
  SqlControlFamilyInstance,
  SqlMigrationPlanOperation,
} from '@internal/family-sql/control';
import { createMigrationPlan } from '@internal/family-sql/control';
import type { SqlControlDriverInstance } from '@internal/sql-contract/types';
import { describe, expect, it } from 'vitest';
import type { MysqlPlanTargetDetails } from '../../src/core/migrations/planner-target-details';
import { createMysqlMigrationRunner } from '../../src/core/migrations/runner';

const DEST = 'sha256:dest';
const ORIGIN = 'sha256:origin';

type Op = SqlMigrationPlanOperation<MysqlPlanTargetDetails>;

interface Scenario {
  readonly signature?: Partial<ContractSignatureRecord> | null;
  readonly holds?: (sql: string) => boolean;
  readonly casWins?: boolean;
  readonly verifies?: boolean;
  /** Prisma's own tables the database has; all three unless given. */
  readonly prismaTables?: readonly string[];
  /** Whether `prisma_signatures` has the `_prisma` space's row, which the space's first migration writes last. */
  readonly prismaRow?: boolean;
}

const PRISMA_TABLES = ['prisma_signatures', 'prisma_config', 'prisma_ledger'];

function op(overrides: Partial<Op> = {}): Op {
  return {
    id: 'table.T',
    label: 'Create table T',
    operationClass: 'additive',
    target: { id: 'mysql', details: { objectType: 'table', name: 'T' } },
    precheck: [{ description: 'absent', sql: 'PRE' }],
    execute: [{ description: 'create', sql: 'EXEC' }],
    postcheck: [{ description: 'present', sql: 'POST' }],
    ...overrides,
  };
}

function setup(scenario: Scenario) {
  const events: string[] = [];
  const driver = {
    familyId: 'sql',
    targetId: 'mysql',
    async query(sql: string, params: readonly unknown[] = []) {
      events.push(sql.split('(')[0] ?? sql);
      if (sql.startsWith('SELECT GET_LOCK')) return { rows: [{ acquired: '1' }] };
      if (sql.includes('information_schema.TABLES')) {
        return {
          rows: (scenario.prismaTables ?? PRISMA_TABLES)
            .filter((name) => params.includes(name))
            .map((name) => ({ name })),
        };
      }
      if (sql.includes('FROM `prisma_signatures`')) {
        return { rows: [{ result: scenario.prismaRow === true ? '1' : '0' }] };
      }
      return { rows: [{ result: scenario.holds?.(sql) === false ? '0' : '1' }] };
    },
    async close() {},
  } as unknown as SqlControlDriverInstance<'mysql'>;
  const signature =
    scenario.signature === undefined || scenario.signature === null
      ? null
      : { storageHash: ORIGIN, profileHash: 'p', invariants: [], ...scenario.signature };
  const family = {
    signatureLocation: 'prisma_signatures',
    async readSignature() {
      return signature;
    },
    async introspect() {
      return {};
    },
    verifySchema() {
      return scenario.verifies === false
        ? { ok: false, summary: 'Schema differs', schema: { issues: [] } }
        : { ok: true };
    },
    async initSignature() {
      events.push('initSignature');
    },
    async updateSignature() {
      events.push('updateSignature');
      return scenario.casWins !== false;
    },
    async writeLedgerEntry() {
      events.push('writeLedgerEntry');
    },
  } as unknown as SqlControlFamilyInstance;
  return { events, driver, family };
}

function run(
  scenario: Scenario,
  plan: {
    readonly operations?: readonly Op[];
    readonly origin?: { readonly storageHash: string; readonly profileHash?: string } | null;
    readonly destination?: { readonly storageHash: string; readonly profileHash?: string };
    readonly providedInvariants?: readonly string[];
    readonly classes?: readonly ('additive' | 'destructive')[];
    readonly contractHash?: string;
    readonly executionChecks?: { readonly idempotencyChecks?: boolean };
    readonly spaceId?: string;
    readonly tables?: readonly string[];
  } = {},
) {
  const { events, driver, family } = setup(scenario);
  const operations = plan.operations ?? [op()];
  const migrationPlan = createMigrationPlan<MysqlPlanTargetDetails>({
    targetId: 'mysql',
    spaceId: plan.spaceId ?? 'app',
    origin: plan.origin ?? null,
    destination: plan.destination ?? { storageHash: DEST },
    operations,
    providedInvariants: plan.providedInvariants ?? [],
  });
  const options = {
    space: plan.spaceId ?? 'app',
    plan: migrationPlan,
    driver,
    destinationContract: {
      storage: {
        storageHash: plan.contractHash ?? DEST,
        namespaces: {
          __unbound__: {
            entries: { table: Object.fromEntries((plan.tables ?? []).map((t) => [t, {}])) },
          },
        },
      },
      profileHash: 'p',
    } as never,
    policy: { allowedOperationClasses: plan.classes ?? ['additive'] },
    frameworkComponents: [],
    ...(plan.executionChecks === undefined ? {} : { executionChecks: plan.executionChecks }),
    migrationEdges: [
      {
        from: ORIGIN,
        to: DEST,
        dirName: 'm',
        migrationHash: 'h',
        operationCount: operations.length,
      } as never,
    ],
  };
  const runner = createMysqlMigrationRunner(family);
  return {
    events,
    execute: () => runner.execute({ driver, perSpaceOptions: [options] }),
    onConnection: () => runner.executeOnConnection(options),
    mismatched: () => runner.executeOnConnection({ ...options, space: 'other' }),
  };
}

async function failureOf(result: Awaited<ReturnType<ReturnType<typeof run>['execute']>>) {
  return result.ok ? undefined : { code: result.failure.code, message: result.failure.message };
}

describe('the MySQL migration runner, refusing an apply', () => {
  it.each([
    [
      'a plan whose destination is not the contract',
      {},
      { contractHash: 'sha256:other' },
      'MIGRATION.DESTINATION_CONTRACT_MISMATCH',
    ],
    [
      'a plan whose destination profile is not the contract’s',
      {},
      { destination: { storageHash: DEST, profileHash: 'other' } },
      'MIGRATION.DESTINATION_CONTRACT_MISMATCH',
    ],
    [
      'an operation the policy does not allow',
      {},
      { operations: [op({ operationClass: 'destructive' })] },
      'MIGRATION.POLICY_VIOLATION',
    ],
    [
      'a plan with an origin and no signature',
      { signature: null },
      { origin: { storageHash: ORIGIN } },
      'MIGRATION.SIGNATURE_ORIGIN_MISMATCH',
    ],
    [
      'a signature at another contract',
      { signature: { storageHash: 'sha256:elsewhere' } },
      { origin: { storageHash: ORIGIN } },
      'MIGRATION.SIGNATURE_ORIGIN_MISMATCH',
    ],
    [
      'a signature at another profile',
      { signature: {} },
      { origin: { storageHash: ORIGIN, profileHash: 'other' } },
      'MIGRATION.SIGNATURE_ORIGIN_MISMATCH',
    ],
    [
      'a failed precheck',
      { holds: (sql: string) => sql !== 'PRE' && sql !== 'POST' },
      {},
      'MIGRATION.PRECHECK_FAILED',
    ],
    [
      'a failed postcheck',
      { holds: (sql: string) => sql !== 'POST' },
      {},
      'MIGRATION.POSTCHECK_FAILED',
    ],
    ['a schema that does not verify', { verifies: false }, {}, 'MIGRATION.SCHEMA_VERIFY_FAILED'],
    [
      'a signature another process advanced',
      { signature: {}, casWins: false },
      { origin: { storageHash: ORIGIN } },
      'MIGRATION.CONCURRENT_CHANGE',
    ],
  ] as const)('refuses %s', async (_name, scenario, plan, code) => {
    const result = await run(scenario, plan).execute();
    expect((await failureOf(result))?.code).toBe(code);
  });

  it.each([
    ['a schema that does not verify', { verifies: false }, {}],
    [
      'a signature another process advanced',
      { signature: {}, casWins: false },
      { origin: { storageHash: ORIGIN } },
    ],
  ] as const)(
    'says the database changed when it refuses %s after an operation ran',
    async (_name, scenario, plan) => {
      const result = await run(scenario, {
        ...plan,
        executionChecks: { idempotencyChecks: false },
      }).execute();
      expect(result.ok ? undefined : result.failure.meta.databaseUnchanged).toBe(false);
    },
  );

  it('names the moved storage hash as the reason a signature another process advanced fails', async () => {
    const result = await run(
      { signature: {}, casWins: false },
      { origin: { storageHash: ORIGIN } },
    ).execute();
    expect(result.ok ? undefined : result.failure.meta).toMatchObject({
      reason: 'storageHash',
      space: 'app',
      expectedStorageHash: ORIGIN,
      foundStorageHash: ORIGIN,
      destinationStorageHash: DEST,
    });
  });

  it.each([
    [['prisma_config', 'prisma_ledger'], 'prisma_signatures does not exist'],
    [[], 'prisma_signatures, prisma_config and prisma_ledger do not exist'],
  ] as const)(
    "refuses to apply the application's space before Prisma's own tables exist, naming those missing: %j",
    async (prismaTables, named) => {
      const applied = run({ prismaTables });
      const result = await applied.execute();
      expect({
        failure: result.ok
          ? undefined
          : { code: result.failure.code, databaseUnchanged: result.failure.meta.databaseUnchanged },
        message: result.ok ? undefined : result.failure.message.endsWith(`${named}.`),
        ran: applied.events.includes('EXEC'),
      }).toEqual({
        failure: { code: 'MIGRATION.PRISMA_TABLES_MISSING', databaseUnchanged: true },
        message: true,
        ran: false,
      });
    },
  );

  it.each(['_prisma_marker', '_prisma_ledger'])(
    "refuses to apply the application's space while the release candidates' %s is left, so a stopped move is never taken as finished",
    async (left) => {
      const applied = run({ prismaTables: [...PRISMA_TABLES, left] });
      const result = await applied.execute();
      expect({
        code: result.ok ? undefined : result.failure.code,
        names: result.ok ? undefined : result.failure.message.includes(left),
        why: result.ok ? undefined : result.failure.why,
        ran: applied.events.includes('EXEC'),
      }).toEqual({
        code: 'MIGRATION.PRISMA_TABLES_MISSING',
        names: true,
        why: expect.stringContaining(
          `from the table \`${left}\`, where the release candidates of Prisma 8 kept them, into \`prisma_signatures\`, \`prisma_config\` and \`prisma_ledger\`, and a run of it stopped part way.`,
        ),
        ran: false,
      });
    },
  );

  it("refuses a release candidate's database that nothing has moved, saying Prisma's tables are missing, not that a move stopped", async () => {
    const result = await run({ prismaTables: ['_prisma_marker', '_prisma_ledger'] }).execute();
    expect(
      result.ok ? undefined : { message: result.failure.message, why: result.failure.why },
    ).toEqual({
      message:
        "Prisma's own tables are missing from this database: prisma_signatures, prisma_config and prisma_ledger do not exist.",
      why: expect.stringContaining('and nothing has applied it to this database.'),
    });
  });

  it.each(['_prisma_marker', '_prisma_ledger'])(
    "applies the application's space when a release candidate's tool created its %s again after the move had finished",
    async (left) => {
      const applied = run({ prismaTables: [...PRISMA_TABLES, left], prismaRow: true });
      const result = await applied.execute();
      expect({ ok: result.ok, signed: applied.events.includes('initSignature') }).toEqual({
        ok: true,
        signed: true,
      });
    },
  );

  it.each(['prisma_config', 'Prisma_Ledger', '_prisma_marker'])(
    'refuses a space other than _prisma whose contract declares the table %s, reserved for Prisma',
    async (table) => {
      await expect(run({}, { tables: ['User', table] }).execute()).rejects.toMatchObject({
        code: 'MIGRATION.CONTRACT_SPACE_VIOLATION',
        meta: { space: 'app', table },
      });
    },
  );

  it('refuses, also when the caller runs one space on its own connection, a contract that declares a table reserved for Prisma', async () => {
    await expect(run({}, { tables: ['_prisma_marker'] }).onConnection()).rejects.toMatchObject({
      code: 'MIGRATION.CONTRACT_SPACE_VIOLATION',
      meta: { space: 'app', table: '_prisma_marker' },
    });
  });

  it('refuses a space that is not the plan’s', async () => {
    await expect(run({}).mismatched()).rejects.toMatchObject({
      code: 'MIGRATION.CONTRACT_SPACE_VIOLATION',
    });
  });
});

describe('the MySQL migration runner, applying', () => {
  it('writes nothing for a self edge that changes nothing', async () => {
    const applied = run(
      { signature: { storageHash: DEST } },
      { origin: { storageHash: DEST }, operations: [] },
    );
    const result = await applied.execute();
    expect({ ok: result.ok, wrote: applied.events.includes('START TRANSACTION') }).toEqual({
      ok: true,
      wrote: false,
    });
  });

  it('runs an operation whose postcheck already holds when idempotency checks are off', async () => {
    const applied = run({}, { executionChecks: { idempotencyChecks: false } });
    await applied.execute();
    expect(applied.events.filter((event) => event === 'EXEC')).toEqual(['EXEC']);
  });

  it('advances an existing signature by compare-and-swap', async () => {
    const applied = run({ signature: {} }, { origin: { storageHash: ORIGIN } });
    expect((await applied.execute()).ok).toBe(true);
    expect(
      applied.events.filter((event) => /Signature|Ledger|TRANSACTION|COMMIT/.test(event)),
    ).toEqual(['START TRANSACTION', 'updateSignature', 'writeLedgerEntry', 'COMMIT']);
  });

  it("applies the _prisma space without Prisma's own tables, and does not check its schema, whose tables introspection hides", async () => {
    const applied = run(
      { prismaTables: [], verifies: false },
      { spaceId: '_prisma', tables: PRISMA_TABLES },
    );
    const result = await applied.execute();
    expect({ ok: result.ok, signed: applied.events.includes('initSignature') }).toEqual({
      ok: true,
      signed: true,
    });
  });

  it('applies nothing for no spaces', async () => {
    const { driver, family } = setup({});
    expect(
      await createMysqlMigrationRunner(family).execute({ driver, perSpaceOptions: [] }),
    ).toMatchObject({ ok: true, value: { perSpaceResults: [] } });
  });
});
