/**
 * Infer -> Emit -> Sign -> Verify for a project on `@prisma/orm-postgres`'s `defineConfig` that names only the schema's path, so the schema itself must list the capabilities the contract requires. `contract infer` writes the `capabilities` block in the form `orm init` writes it, naming the list of the database's own version, and the emitted contract signs and verifies against that database with no warning about the list.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { withClient } from '@repo/test-utils';
import { join } from 'pathe';
import stripAnsi from 'strip-ansi';
import { describe, expect, it } from 'vitest';
import { withTempDir, writeProjectManifest } from '../utils/cli-test-helpers';
import {
  type EngineCommandResult,
  type JourneyContext,
  runContractEmit,
  runContractInfer,
  runDbSign,
  runDbVerify,
  timeouts,
  useDevDatabase,
} from '../utils/journey-test-helpers';

const JOURNEY_FIXTURES = join(__dirname, '../fixtures/cli/cli-e2e-test-app/fixtures/cli-journeys');

const CREATE_USER_TABLE = `
CREATE TABLE "user" (
  "id"    integer PRIMARY KEY,
  "email" text NOT NULL
);
`;

const OLDEST_SUPPORTED = 15;
const NEWEST_SUPPORTED = 18;

function output(run: EngineCommandResult): string {
  return `${stripAnsi(run.stderr)}\n${stripAnsi(run.stdout)}`;
}

/** A project whose config is the facade's `defineConfig` with `contract: './contract.prisma'` and no list. */
function setupFacadeProject(createTempDir: () => string, connectionString: string): JourneyContext {
  const testDir = createTempDir();
  writeProjectManifest(testDir);
  mkdirSync(join(testDir, 'migrations'), { recursive: true });
  const config = readFileSync(
    join(JOURNEY_FIXTURES, 'prisma.config.printed-contract.ts'),
    'utf-8',
  ).replace(/\{\{DB_URL\}\}/g, () => connectionString);
  const configPath = join(testDir, 'prisma.config.ts');
  writeFileSync(configPath, config, 'utf-8');
  return { testDir, configPath, outputDir: testDir };
}

/** The list `@prisma/orm-postgres` supplies for the server's version: its major version, held to the supported range. */
async function versionListOf(connectionString: string): Promise<string> {
  const versionNumber = await withClient(connectionString, async (client) => {
    const result = await client.query<{ server_version_num: string }>('SHOW server_version_num');
    return Number(result.rows[0]?.server_version_num);
  });
  const major = Math.floor(versionNumber / 10000);
  return `postgres${Math.min(Math.max(major, OLDEST_SUPPORTED), NEWEST_SUPPORTED)}`;
}

withTempDir(({ createTempDir }) => {
  describe('Journey: infer -> emit -> sign -> verify with the capabilities block infer writes', () => {
    const db = useDevDatabase({
      onReady: (cs) => withClient(cs, (client) => client.query(CREATE_USER_TABLE)),
    });

    it(
      "infer lists the database version's capabilities and the driver's, and the contract signs and verifies",
      async () => {
        const ctx = setupFacadeProject(createTempDir, db.connectionString);
        const versionList = await versionListOf(db.connectionString);

        const infer = await runContractInfer(ctx, ['--output', 'contract.prisma']);
        expect(infer.exitCode, `contract infer\n${output(infer)}`).toBe(0);
        const inferred = readFileSync(join(ctx.testDir, 'contract.prisma'), 'utf-8');
        expect(inferred).toContain(`capabilities {\n  +${versionList}\n  +postgresDriver\n}`);

        const emit = await runContractEmit(ctx, ['--json']);
        expect(emit.exitCode, `contract emit\n${output(emit)}`).toBe(0);
        expect(output(emit)).not.toContain('CONTRACT.REQUIRED_CAPABILITIES_NOT_LISTED');
        expect(output(emit)).not.toContain('CONTRACT.CONNECTION_CAPABILITIES_NOT_LISTED');

        const sign = await runDbSign(ctx, ['--json']);
        expect(sign.exitCode, `db sign\n${output(sign)}`).toBe(0);

        const verify = await runDbVerify(ctx, ['--json']);
        expect(verify.exitCode, `db verify\n${output(verify)}`).toBe(0);
      },
      timeouts.spinUpPpgDev,
    );
  });
});
