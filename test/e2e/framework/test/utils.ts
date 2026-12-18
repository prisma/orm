import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import arktypeJson from '@prisma/orm-extension-arktype-json/control';
import arktypeJsonRuntime from '@prisma/orm-extension-arktype-json/runtime';
import pgvector from '@prisma/orm-extension-pgvector/control';
import pgvectorRuntime from '@prisma/orm-extension-pgvector/runtime';
import type { Db } from '@prisma/orm-postgres/builder/types';
import type { Contract } from '@prisma/orm-postgres/contract/types';
import { type ControlClient, createPostgresControlClient } from '@prisma/orm-postgres/control';
import type { SqlStorage } from '@prisma/orm-postgres/family-contract/types';
import type { ExecutionContext, QueryableRuntime } from '@prisma/orm-postgres/family-runtime';
import { materialiseExtensionMigrationPackageIfMissing } from '@prisma/orm-postgres/migration-tools/io';
import { emitContractSpaceArtifacts } from '@prisma/orm-postgres/migration-tools/spaces';
import postgres, { type PostgresClient } from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';
import { PostgresContractSerializer } from '@prisma/orm-postgres/target/runtime';
import { withClient, withDevDatabase } from '@repo/test-utils';
import type { Client } from 'pg';

const TEST_INVOCATION = { cwd: process.cwd(), configPath: undefined, dbGiven: false };

const execFileAsync = promisify(execFile);

export async function collect<T>(iter: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iter) out.push(item);
  return out;
}

/**
 * Creates a control client configured for the e2e test stack (Postgres + pgvector).
 * Used for database initialization via dbInit.
 */
export function createControlClientForTests(connectionString: string): ControlClient {
  return createPostgresControlClient({
    connection: connectionString,
    extensions: [pgvector, arktypeJson],
  });
}

/**
 * Loads a contract from disk (already-emitted artifact).
 * This helper DRYs up the common pattern of loading contracts in e2e tests.
 * The contract type should be specified from the emitted contract.d.ts file.
 */
export async function loadContractFromDisk<
  TContract extends Contract<SqlStorage> = Contract<SqlStorage>,
>(contractJsonPath: string): Promise<TContract> {
  const contractJson = await loadRawContractFromDisk(contractJsonPath);
  return new PostgresContractSerializer().deserializeContract(contractJson) as TContract;
}

async function loadRawContractFromDisk(contractJsonPath: string): Promise<Record<string, unknown>> {
  const contractJsonContent = await readFile(contractJsonPath, 'utf-8');
  return JSON.parse(contractJsonContent) as Record<string, unknown>;
}

/**
 * Emits a contract via CLI and verifies the emitted artifacts match the committed
 * contract.json and contract.d.ts. The committed files are read before the emit
 * overwrites them; if the emit fails or its output differs, they are restored and the helper throws.
 * Returns the emitted contract for further use in the test.
 */
export async function emitAndVerifyContract(
  cliPath: string,
  configPath: string,
  expectedContractJsonPath: string,
): Promise<Contract<SqlStorage>> {
  const expectedContractDtsPath = join(dirname(expectedContractJsonPath), 'contract.d.ts');
  const expectedJson = await readFile(expectedContractJsonPath, 'utf-8');
  const expectedDts = await readFile(expectedContractDtsPath, 'utf-8');
  const restoreCommitted = async () => {
    await writeFile(expectedContractJsonPath, expectedJson);
    await writeFile(expectedContractDtsPath, expectedDts);
  };

  try {
    await execFileAsync('node', [cliPath, 'contract', 'emit', '--config', configPath]);
  } catch (error) {
    await restoreCommitted();
    throw error;
  }

  const emittedJson = await readFile(expectedContractJsonPath, 'utf-8');
  const emittedDts = await readFile(expectedContractDtsPath, 'utf-8');

  if (emittedJson !== expectedJson || emittedDts !== expectedDts) {
    await restoreCommitted();
    throw new Error(
      `Emitted contract artifacts do not match the committed ones in ${dirname(expectedContractJsonPath)}. Run \`pnpm fixtures:check\` to see the drift.`,
    );
  }

  return new PostgresContractSerializer().deserializeContract(
    JSON.parse(emittedJson) as Record<string, unknown>,
  ) as Contract<SqlStorage>;
}

/**
 * Materialise pgvector's pinned contract-space artifacts under
 * `<migrationsDir>/pgvector/...`. The e2e contracts declare pgvector
 * in their extension packs, so the per-space `db init` flow requires
 * its head ref and migrations to be present on disk.
 */
async function materialisePgvectorPinnedArtifacts(migrationsDir: string): Promise<void> {
  const space = pgvector.contractSpace;
  if (!space) {
    throw new Error('pgvector descriptor must declare a contractSpace');
  }
  await emitContractSpaceArtifacts(migrationsDir, 'pgvector', {
    contract: space.contractJson,
    contractDts: '// rendered .d.ts for pgvector contract space\nexport interface Contract {}\n',
    headRef: { hash: space.headRef.hash, invariants: [...space.headRef.invariants] },
  });
  for (const migration of space.migrations) {
    await materialiseExtensionMigrationPackageIfMissing(join(migrationsDir, 'pgvector'), migration);
  }
}

export async function withE2eMigrationsDir<T>(
  callback: (migrationsDir: string) => Promise<T>,
): Promise<T> {
  const migrationsDir = await mkdtemp(join(tmpdir(), 'prisma-8-e2e-migrations-'));
  try {
    await materialisePgvectorPinnedArtifacts(migrationsDir);
    return await callback(migrationsDir);
  } finally {
    await rm(migrationsDir, { recursive: true, force: true });
  }
}

export async function runDbInit(options: {
  readonly connectionString: string;
  readonly contractJsonPath: string;
  readonly migrationsDir?: string;
}): Promise<void> {
  const { connectionString, contractJsonPath } = options;
  const contractJson = await loadRawContractFromDisk(contractJsonPath);
  const controlClient = createControlClientForTests(connectionString);

  const invoke = async (migrationsDir: string): Promise<void> => {
    const result = await controlClient.dbInit({
      invocation: TEST_INVOCATION,
      contract: contractJson,
      mode: 'apply',
      migrationsDir,
    });
    if (!result.ok) {
      throw new Error(
        `dbInit failed: ${result.failure.message}\n${JSON.stringify(result.failure, null, 2)}`,
      );
    }
  };

  try {
    if (options.migrationsDir !== undefined) {
      await invoke(options.migrationsDir);
      return;
    }
    await withE2eMigrationsDir(invoke);
  } finally {
    await controlClient.close();
  }
}

async function getPlannedDdlSql(options: {
  readonly connectionString: string;
  readonly contract: Record<string, unknown>;
  readonly migrationsDir?: string;
}): Promise<string> {
  const { connectionString, contract } = options;
  const controlClient = createControlClientForTests(connectionString);

  const invoke = async (migrationsDir: string): Promise<string> => {
    const result = await controlClient.dbInit({
      invocation: TEST_INVOCATION,
      contract,
      mode: 'plan',
      connection: connectionString,
      migrationsDir,
    });
    if (!result.ok) {
      throw new Error(`dbInit plan failed: ${result.failure.message}`);
    }

    const sqlStatements =
      result.value.plan.preview?.statements
        .filter((s) => s.language === 'sql')
        .map((s) => s.text) ?? [];
    return sqlStatements.join(';\n\n');
  };

  try {
    if (options.migrationsDir !== undefined) {
      return await invoke(options.migrationsDir);
    }
    return await withE2eMigrationsDir(invoke);
  } finally {
    await controlClient.close();
  }
}

/**
 * Test context provided to test callbacks by `withTestRuntime`.
 * Contains all the setup needed for e2e tests against a real database.
 */
export interface TestRuntimeContext<TContract extends Contract<SqlStorage>> {
  /** The validated contract loaded from disk */
  readonly contract: TContract;
  /** The SQL query context for building queries */
  readonly context: ExecutionContext<TContract>;
  /** The test runtime for executing queries */
  readonly runtime: QueryableRuntime;
  /** The client's `prepare`, for prepared statements */
  readonly prepare: PostgresClient<TContract>['prepare'];
  /** The sql-builder proxy for building and executing queries */
  readonly db: Db<TContract>;
  /** The raw pg client for direct SQL queries */
  readonly client: Client;
  /** The DDL SQL generated for the contract */
  readonly sql: string;
}

/**
 * Sets up a complete test environment with database, contract, and runtime.
 * This helper DRYs up the common e2e test setup pattern:
 * - Loads contract from disk
 * - Spins up a dev database
 * - Runs db init (migrations)
 * - Creates adapter, context, and runtime
 * - Ensures runtime is closed after the test
 *
 * @example
 * ```typescript
 * it('runs a query', async () => {
 *   await withTestRuntime<Contract>(contractJsonPath, async ({ db, runtime }) => {
 *     const plan = db.public.user.select('id').build();
 *     const rows = await executePlanAndCollect(runtime, plan);
 *     expect(rows.length).toBeGreaterThan(0);
 *   });
 * });
 * ```
 */
export async function withTestRuntime<TContract extends Contract<SqlStorage>>(
  contractJsonPath: string,
  callback: (ctx: TestRuntimeContext<TContract>) => Promise<void>,
): Promise<void> {
  const contractJson = await loadRawContractFromDisk(contractJsonPath);

  await withDevDatabase(async ({ connectionString }) => {
    await withE2eMigrationsDir(async (migrationsDir) => {
      const sql = await getPlannedDdlSql({
        connectionString,
        contract: contractJson,
        migrationsDir,
      });
      await runDbInit({ connectionString, contractJsonPath, migrationsDir });

      await withClient(connectionString, async (client: Client) => {
        const postgresClient = postgres({
          contract: contractFromJson<TContract>(contractJson),
          pg: client,
          extensions: [pgvectorRuntime, arktypeJsonRuntime],
        });
        const runtime = await postgresClient.connect();

        try {
          await callback({
            contract: postgresClient.contract,
            context: postgresClient.context,
            runtime,
            prepare: postgresClient.prepare,
            db: postgresClient.sql,
            client,
            sql,
          });
        } finally {
          await postgresClient.close();
        }
      });
    });
  });
}
