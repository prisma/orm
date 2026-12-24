/**
 * PostgreSQL doesn't compare a database with the views of a contract yet, so every command that compares, changes or signs a database refuses a contract with one. `db verify` compares only after it has found a signature, which no database can have for such a contract, so without `--schema-only` it reports the missing one. None leaves a table of the application or its signature behind. `db migrate` reaches the refusal with a migration that `migration plan` wrote.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import {
  type EngineCommandResult,
  engineError,
  type JourneyContext,
  parseJsonOutput,
  planMigrationAndSelfEmit,
  runContractEmit,
  runDbInit,
  runDbSign,
  runDbUpdate,
  runDbVerify,
  runMigrate,
  setupJourney,
  sql,
  timeouts,
  useDevDatabase,
} from '../utils/journey-test-helpers';

const VIEW_CONTRACT = join(__dirname, '../views/fixtures/view/contract');

async function planAndMigrate(ctx: JourneyContext): Promise<EngineCommandResult> {
  const planned = await planMigrationAndSelfEmit(ctx, ['--name', 'initial']);
  expect(planned.exitCode, planned.stderr).toBe(0);
  return runMigrate(ctx, ['--json']);
}

withTempDir(({ createTempDir }) => {
  describe('a contract with a view on PostgreSQL', () => {
    const db = useDevDatabase();

    async function projectWithView(connectionString: string): Promise<JourneyContext> {
      const ctx = setupJourney({ connectionString, createTempDir });
      writeFileSync(
        join(ctx.testDir, 'contract.ts'),
        `export { contract } from ${JSON.stringify(VIEW_CONTRACT)};\n`,
      );
      const emitted = await runContractEmit(ctx);
      expect(emitted.exitCode, emitted.stderr).toBe(0);
      return ctx;
    }

    it(
      'does not pass db verify, which finds no signature',
      async () => {
        const verified = await runDbVerify(await projectWithView(db.connectionString), ['--json']);
        expect(verified.exitCode).not.toBe(0);
        expect(parseJsonOutput(verified)).toMatchObject({ outcome: 'signature-mismatch' });
      },
      timeouts.spinUpPpgDev,
    );

    it.each<[string, (ctx: JourneyContext) => Promise<EngineCommandResult>]>([
      ['db verify --schema-only', (ctx) => runDbVerify(ctx, ['--schema-only', '--json'])],
      ['db sign', (ctx) => runDbSign(ctx, ['--json'])],
      ['db init', (ctx) => runDbInit(ctx, ['--json'])],
      ['db init --dry-run', (ctx) => runDbInit(ctx, ['--dry-run', '--json'])],
      ['db update', (ctx) => runDbUpdate(ctx, ['--json'])],
      ['db update --dry-run', (ctx) => runDbUpdate(ctx, ['--dry-run', '--json'])],
      ['db migrate', planAndMigrate],
    ])(
      'is refused by %s, which leaves no table and no signature of the application',
      async (_, run) => {
        const ctx = await projectWithView(db.connectionString);

        const refused = await run(ctx);

        expect(refused.exitCode).not.toBe(0);
        expect(engineError(refused), refused.stderr).toMatchObject({
          code: 'CONTRACT.ARGUMENT_INVALID',
          meta: { view: 'customer_totals', namespaceId: 'public' },
        });
        const { rows: tables } = await sql(
          db.connectionString,
          "SELECT to_regclass('public.customer') AS customer, to_regclass('prisma.signatures') AS signatures",
        );
        expect(tables[0]?.['customer']).toBeNull();
        if (tables[0]?.['signatures'] !== null) {
          const signed = await sql(
            db.connectionString,
            "SELECT space FROM prisma.signatures WHERE space = 'app'",
          );
          expect(signed.rows).toEqual([]);
        }
      },
      timeouts.spinUpPpgDev,
    );
  });
});
