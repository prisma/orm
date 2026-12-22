/**
 * Adopting a database built by Prisma 7 from a schema whose datasource lists `extensions = [vector, pg_trgm]`, with the pgvector pack composed in `prisma.config.ts`. Neither entry names a schema, so `contract emit` declares both in the application's unbound namespace and writes no pinned folder. `db sign` writes the application's signature without running a migration, `db verify --strict` is clean, and a fresh database built from `migrations/` alone ends up with both extensions.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { withClient, withDevDatabase } from '@repo/test-utils';
import { join } from 'pathe';
import stripAnsi from 'strip-ansi';
import { describe, expect, it } from 'vitest';
import { withTempDir, writeProjectManifest } from '../utils/cli-test-helpers';
import {
  type JourneyContext,
  planMigrationAndSelfEmit,
  runContractEmit,
  runDbSign,
  runDbVerify,
  runMigrate,
  timeouts,
  useDevDatabase,
} from '../utils/journey-test-helpers';

const JOURNEY_FIXTURES = join(__dirname, '../fixtures/cli/cli-e2e-test-app/fixtures/cli-journeys');

const PRISMA7_DATABASE = `
  CREATE EXTENSION IF NOT EXISTS "pg_trgm";
  CREATE EXTENSION IF NOT EXISTS "vector";
  CREATE TABLE "User" (
    "id" INTEGER NOT NULL,
    "email" TEXT NOT NULL,
    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
  );
`;

function setupProject(createTempDir: () => string, connectionString: string): JourneyContext {
  const testDir = createTempDir();
  writeProjectManifest(testDir);
  mkdirSync(join(testDir, 'migrations'), { recursive: true });
  copyFileSync(
    join(JOURNEY_FIXTURES, 'schema.prisma7-extensions.prisma'),
    join(testDir, 'schema.prisma'),
  );
  const configPath = join(testDir, 'prisma.config.ts');
  writeFileSync(
    configPath,
    readFileSync(join(JOURNEY_FIXTURES, 'prisma.config.prisma7.pgvector.ts'), 'utf-8').replace(
      /\{\{DB_URL\}\}/g,
      () => connectionString,
    ),
  );
  return { testDir, configPath, outputDir: testDir };
}

function output(run: { readonly stdout: string; readonly stderr: string }): string {
  return stripAnsi(`${run.stdout}\n${run.stderr}`);
}

async function installedExtensions(connectionString: string): Promise<readonly string[]> {
  return withClient(connectionString, async (client) => {
    const result = await client.query(
      "SELECT extname FROM pg_extension WHERE extname IN ('pg_trgm', 'vector') ORDER BY extname",
    );
    return result.rows.map((row) => row.extname);
  });
}

async function signatureInvariants(
  connectionString: string,
): Promise<Record<string, readonly string[]>> {
  return withClient(connectionString, async (client) => {
    const result = await client.query(
      "SELECT space, invariants FROM prisma.signatures WHERE space <> '_prisma' ORDER BY space",
    );
    return Object.fromEntries(result.rows.map((row) => [row.space, row.invariants]));
  });
}

interface EmittedContract {
  readonly storage: {
    readonly namespaces: Record<string, { readonly entries: { readonly extension?: object } }>;
  };
}

function declaredExtensions(testDir: string): Record<string, object | undefined> {
  const contract: EmittedContract = JSON.parse(
    readFileSync(join(testDir, 'contract.json'), 'utf-8'),
  );
  return Object.fromEntries(
    Object.entries(contract.storage.namespaces).map(([id, namespace]) => [
      id,
      namespace.entries.extension,
    ]),
  );
}

withTempDir(({ createTempDir }) => {
  describe('adopting a Prisma 7 database whose datasource lists vector and pg_trgm', () => {
    const db = useDevDatabase({
      onReady: (cs) => withClient(cs, (client) => client.query(PRISMA7_DATABASE)),
    });

    it(
      'emits, signs, verifies strictly, and rebuilds a fresh database from migrations',
      async () => {
        const ctx = setupProject(createTempDir, db.connectionString);

        const emit = await runContractEmit(ctx);
        expect(emit.exitCode, `contract emit\n${output(emit)}`).toBe(0);
        expect(declaredExtensions(ctx.testDir)).toEqual({
          public: undefined,
          unbound: {
            vector: { kind: 'extension', name: 'vector' },
            pg_trgm: { kind: 'extension', name: 'pg_trgm' },
          },
        });
        expect(existsSync(join(ctx.testDir, 'migrations', 'pgvector'))).toBe(false);

        const sign = await runDbSign(ctx);
        expect(sign.exitCode, `db sign\n${output(sign)}`).toBe(0);
        expect(await signatureInvariants(db.connectionString)).toEqual({ app: [] });

        const verify = await runDbVerify(ctx, ['--strict']);
        expect(verify.exitCode, `db verify --strict\n${output(verify)}`).toBe(0);

        const plan = await planMigrationAndSelfEmit(ctx, ['--name', 'init']);
        expect(plan.exitCode, `migration plan\n${output(plan)}`).toBe(0);

        await withDevDatabase(async ({ connectionString }) => {
          const fresh = await runMigrate(ctx, ['--db', connectionString]);
          expect(fresh.exitCode, `db migrate on a fresh database\n${output(fresh)}`).toBe(0);
          expect(await installedExtensions(connectionString)).toEqual(['pg_trgm', 'vector']);
          expect(await signatureInvariants(connectionString)).toEqual({ app: [] });
          const verifyFresh = await runDbVerify(ctx, ['--strict', '--db', connectionString]);
          expect(verifyFresh.exitCode, `db verify --strict\n${output(verifyFresh)}`).toBe(0);
        });
      },
      timeouts.spinUpPpgDev * 2,
    );
  });
});
