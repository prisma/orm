/**
 * The application declares the `vector` extension in a namespace of its own, `extensions`, and `db init` against PGlite, which ships `vector`, creates schema `extensions`, then the extension in it, then the `Doc` table whose `vector(N)` column needs it. The pgvector package carries no contract space, so only the application's space is signed. The column's type is written unqualified, so the connection's search path includes `extensions`.
 */

import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgresAdapterDescriptor from '@internal/adapter-postgres/control';
import { executeDbInit } from '@internal/cli/test';
import { computeStorageHash } from '@internal/contract/hashing';
import { type Contract, profileHash } from '@internal/contract/types';
import postgresDriverDescriptor from '@internal/driver-postgres/control';
import pgvectorExtensionDescriptor from '@internal/extension-pgvector/control';
import sqlFamilyDescriptor from '@internal/family-sql/control';
import { createControlStack } from '@internal/framework-components/control';
import { normalizeSqlStorage } from '@internal/sql-contract/normal-form';
import type { SqlStorage } from '@internal/sql-contract/types';
import postgresTargetDescriptor from '@internal/target-postgres/control';
import { applicationDomainOf, createDevDatabase, timeouts } from '@repo/test-utils';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrismaTables } from './postgres-bootstrap';

const TEST_INVOCATION = { cwd: process.cwd(), configPath: undefined, dbGiven: false };

const VECTOR_CODEC_ID = 'pg/vector@1' as const;
const EXTENSION_SCHEMA = 'extensions' as const;

const APP_PROFILE_HASH = profileHash('pgvector-e2e-app-profile-v1');
const APP_TABLE = 'Doc';
const APP_FIELD = 'embedding';
const VECTOR_LENGTH = 3;

/** Where the contract declares `vector`: a namespace of its own, the unbound namespace, or nowhere. */
type VectorDeclaration = typeof EXTENSION_SCHEMA | 'unbound' | 'none';

function buildAppContract(declaration: VectorDeclaration = EXTENSION_SCHEMA): Contract<SqlStorage> {
  return familyInstance.deserializeContract(
    buildAppContractDocument(declaration),
  ) as Contract<SqlStorage>;
}

function vectorNamespace(declaration: VectorDeclaration) {
  const entries = { table: {}, extension: { vector: { kind: 'extension', name: 'vector' } } };
  if (declaration === 'none') return {};
  if (declaration === 'unbound') {
    return { unbound: { id: 'unbound', kind: 'postgres-unbound-schema', entries } };
  }
  return { [EXTENSION_SCHEMA]: { id: EXTENSION_SCHEMA, kind: 'postgres-schema', entries } };
}

/** The contract document with the storage hash its storage gives, as `contract emit` writes it. */
function withItsStorageHash<T extends { readonly storage: Record<string, unknown> }>(
  document: T,
): T {
  const { storageHash: _placeholder, ...storage } = document.storage;
  const storageHash = computeStorageHash({ storage, normalizeStorage: normalizeSqlStorage });
  return { ...document, storage: { ...document.storage, storageHash } };
}

function buildAppContractDocument(declaration: VectorDeclaration = EXTENSION_SCHEMA) {
  const embeddingColumn = {
    codecId: VECTOR_CODEC_ID,
    dataType: 'pgvector/vector',
    nullable: false,
    many: false as const,
    typeParams: { length: VECTOR_LENGTH },
  };

  return withItsStorageHash({
    formatVersion: 1,
    target: 'postgres',
    targetFamily: 'sql',
    profileHash: APP_PROFILE_HASH,
    storage: {
      storageHash: '',
      namespaces: {
        ...vectorNamespace(declaration),
        public: {
          id: 'public',
          kind: 'postgres-schema',
          entries: {
            table: {
              [APP_TABLE]: {
                columns: {
                  id: { codecId: 'pg/text@1', dataType: 'pg/text', nullable: false, many: false },
                  [APP_FIELD]: embeddingColumn,
                },
                primaryKey: { columns: ['id'] },
                uniques: [],
                indexes: [],
                foreignKeys: [],
              },
            },
          },
        },
      },
    },
    roots: {},
    domain: applicationDomainOf({ models: {} }),
    requiredCapabilities: [],
    extensions: {},
    meta: {},
  });
}

const controlStack = createControlStack({
  family: sqlFamilyDescriptor,
  target: postgresTargetDescriptor,
  adapter: postgresAdapterDescriptor,
  driver: postgresDriverDescriptor,
  extensions: [pgvectorExtensionDescriptor],
});
const familyInstance = sqlFamilyDescriptor.create(controlStack);
const controlAdapter = postgresAdapterDescriptor.create(controlStack);

const frameworkComponents = [
  postgresTargetDescriptor,
  postgresAdapterDescriptor,
  postgresDriverDescriptor,
  pgvectorExtensionDescriptor,
] as const;

interface TestProject {
  readonly projectRoot: string;
  readonly migrationsDir: string;
}

async function setupTestProject(): Promise<TestProject> {
  const projectRoot = await mkdtemp(join(tmpdir(), 'pgvector-db-init-'));
  const migrationsDir = join(projectRoot, 'migrations');
  await mkdir(migrationsDir, { recursive: true });
  return { projectRoot, migrationsDir };
}

describe('an application that declares vector in a named namespace, through db init (PGlite)', {
  concurrent: false,
  timeout: timeouts.spinUpPpgDev,
}, () => {
  let database: Awaited<ReturnType<typeof createDevDatabase>>;
  let driver: Awaited<ReturnType<typeof postgresDriverDescriptor.create>> | undefined;
  let project: TestProject | undefined;

  beforeAll(async () => {
    database = await createDevDatabase();
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    if (database) await database.close();
  }, timeouts.spinUpPpgDev);

  beforeEach(async () => {
    driver = await postgresDriverDescriptor.create(database.connectionString);
    await driver.query('drop schema if exists public cascade');
    await driver.query('drop schema if exists prisma cascade');
    await driver.query(`drop schema if exists ${EXTENSION_SCHEMA} cascade`);
    await driver.query('create schema public');
    await driver.query(`set search_path to public, ${EXTENSION_SCHEMA}`);
    await createPrismaTables(driver);
  }, timeouts.spinUpPpgDev);

  afterEach(async () => {
    if (driver) {
      await driver.close();
      driver = undefined;
    }
    if (project) {
      await rm(project.projectRoot, { recursive: true, force: true });
      project = undefined;
    }
  });

  it('plans the schema, then the extension in it, then the table that uses its type', async () => {
    project = await setupTestProject();

    const result = await executeDbInit({
      invocation: TEST_INVOCATION,
      driver: driver!,
      adapter: controlAdapter,
      familyInstance,
      contract: buildAppContract(),
      mode: 'plan',
      migrations: postgresTargetDescriptor.migrations,
      contractSerializer: postgresTargetDescriptor.contractSerializer,
      frameworkComponents: [...frameworkComponents],
      migrationsDir: project.migrationsDir,
      targetId: 'postgres',
      extensions: [pgvectorExtensionDescriptor],
    });

    if (!result.ok) {
      throw new Error(
        `Expected plan ok but got failure: ${JSON.stringify(result.failure, null, 2)}`,
      );
    }
    const opIdsInOrder = result.value.plan.operations.map((op: { readonly id: string }) => op.id);
    const schemaIdx = opIdsInOrder.indexOf(`schema.${EXTENSION_SCHEMA}`);
    const extensionIdx = opIdsInOrder.indexOf('extension.vector');
    const appDocIdx = opIdsInOrder.findIndex((id: string) => id.includes(APP_TABLE));

    expect(schemaIdx).toBeGreaterThanOrEqual(0);
    expect(extensionIdx).toBeGreaterThan(schemaIdx);
    expect(appDocIdx).toBeGreaterThan(extensionIdx);
  });

  it('creates the extension in its schema and the table; signs only the application; a Doc row round-trips', async () => {
    project = await setupTestProject();

    const result = await executeDbInit({
      invocation: TEST_INVOCATION,
      driver: driver!,
      adapter: controlAdapter,
      familyInstance,
      contract: buildAppContract(),
      mode: 'apply',
      migrations: postgresTargetDescriptor.migrations,
      contractSerializer: postgresTargetDescriptor.contractSerializer,
      frameworkComponents: [...frameworkComponents],
      migrationsDir: project.migrationsDir,
      targetId: 'postgres',
      extensions: [pgvectorExtensionDescriptor],
    });

    if (!result.ok) {
      throw new Error(
        `Expected db apply success but got failure: ${JSON.stringify(result.failure, null, 2)}`,
      );
    }

    const signatures = await driver!.query<{ space: string; core_hash: string }>(
      "select space, core_hash from prisma.signatures where space <> '_prisma' order by space",
    );
    expect(signatures.rows).toEqual([
      { space: 'app', core_hash: buildAppContractDocument().storage.storageHash },
    ]);

    const installed = await driver!.query<{ schema: string }>(
      "select n.nspname as schema from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'vector'",
    );
    expect(installed.rows).toEqual([{ schema: EXTENSION_SCHEMA }]);

    const docTable = await driver!.query<{ exists: boolean }>(
      `select to_regclass('public."${APP_TABLE}"') is not null as exists`,
    );
    expect(docTable.rows[0]?.exists).toBe(true);

    await driver!.query(
      `insert into public."${APP_TABLE}" ("id", "${APP_FIELD}") values ($1, $2::vector)`,
      ['doc-1', '[1,2,3]'],
    );
    const row = await driver!.query<{ id: string; embedding: string }>(
      `select "id", "${APP_FIELD}"::text as embedding from public."${APP_TABLE}"`,
    );
    expect(row.rows).toEqual([{ id: 'doc-1', embedding: '[1,2,3]' }]);
  });

  async function initApplying(declaration: VectorDeclaration) {
    project = await setupTestProject();
    return executeDbInit({
      invocation: TEST_INVOCATION,
      driver: driver!,
      adapter: controlAdapter,
      familyInstance,
      contract: buildAppContract(declaration),
      mode: 'apply',
      migrations: postgresTargetDescriptor.migrations,
      contractSerializer: postgresTargetDescriptor.contractSerializer,
      frameworkComponents: [...frameworkComponents],
      migrationsDir: project.migrationsDir,
      targetId: 'postgres',
      extensions: [pgvectorExtensionDescriptor],
    });
  }

  async function databaseState() {
    const extension = await driver!.query<{ schema: string }>(
      "select n.nspname as schema from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'vector'",
    );
    const table = await driver!.query<{ exists: boolean }>(
      `select to_regclass('public."${APP_TABLE}"') is not null as exists`,
    );
    return {
      vectorIn: extension.rows.map((row) => row.schema),
      tableExists: table.rows[0]?.exists,
    };
  }

  it("rolls back an unbound vector that the search path puts in Prisma's schema, with advice", async () => {
    await driver!.query('set search_path to prisma, public');

    const result = await initApplying('unbound');

    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).toContain(
      'extension \\"vector\\" is installed in schema \\"prisma\\", which is reserved for Prisma\'s own tables',
    );
    expect(await databaseState()).toEqual({ vectorIn: [], tableExists: false });
  });

  it('rolls back a vector column whose extension no contract declares, leaving the database unchanged', async () => {
    const result = await initApplying('none');

    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).toContain('type \\"vector\\" does not exist');
    expect(await databaseState()).toEqual({ vectorIn: [], tableExists: false });
  });
});
