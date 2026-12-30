import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import sqliteAdapter from '@internal/adapter-sqlite/control';
import { type Contract, UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import sqliteControlDriver from '@internal/driver-sqlite/control';
import sql from '@internal/family-sql/control';
import { INIT_ADDITIVE_POLICY } from '@internal/family-sql/test';
import {
  APP_SPACE_ID,
  createControlStack,
  planOriginOf,
} from '@internal/framework-components/control';
import { buildFabricatedMigrationEdge } from '@internal/migration-tools/aggregate-planning';
import type { SqlStorage } from '@internal/sql-contract/types';
import { defineConfig } from '@internal/sqlite/config';
import { defineContract, sort, sqlite3_38, sqliteDriver } from '@internal/sqlite/contract-builder';
import { createSqliteControlClient } from '@internal/sqlite/control';
import sqliteTarget from '@internal/target-sqlite/control';
import { timeouts } from '@repo/test-utils';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { createSqlitePrismaTables } from '../sqlite-bootstrap';

const controlStack = createControlStack({
  family: sql,
  target: sqliteTarget,
  adapter: sqliteAdapter,
  driver: sqliteControlDriver,
  extensions: [],
});
const familyInstance = sql.create(controlStack);
const planner = sqliteTarget.createPlanner(sqliteAdapter.create(controlStack));
const frameworkComponents = [sqliteTarget, sqliteAdapter] as const;

type Driver = Awaited<ReturnType<typeof sqliteControlDriver.create>>;

const exampleSchema = (titleIndex: string) => `// use prisma-8

model Post {
  id        Int      @id
  userId    Int
  createdAt DateTime
  title     String?

  @@index([userId, sort(createdAt, Desc)])
  ${titleIndex}
}
`;

async function emitPsl(schema: string) {
  const directory = mkdtempSync(join(tmpdir(), 'pn-index-sort-'));
  const path = join(directory, 'schema.prisma');
  writeFileSync(path, schema);
  const { contract } = defineConfig({
    contract: { path, requiredCapabilities: [...sqlite3_38, ...sqliteDriver] },
  });
  if (contract?.typesModule === undefined) throw new Error('defineConfig set no contract types');
  const client = createSqliteControlClient();
  try {
    const result = await client.emit({
      contractConfig: {
        source: contract.source,
        output: contract.output ?? 'contract.json',
        typesModule: contract.typesModule,
      },
    });
    return result.ok
      ? {
          ok: true as const,
          contract: sqliteTarget.contractSerializer.deserializeContract(
            JSON.parse(result.value.contractJson),
          ) as Contract<SqlStorage>,
        }
      : { ok: false as const, failure: result.failure };
  } finally {
    await client.close();
    rmSync(directory, { recursive: true, force: true });
  }
}

function typeScriptContract(titleOrdering: { readonly direction: 'asc'; readonly nulls?: 'last' }) {
  return defineContract(
    { requiredCapabilities: [...sqlite3_38, ...sqliteDriver] },
    ({ field, model, type }) => ({
      models: {
        Post: model('Post', {
          fields: {
            id: field.column(type.Int()).id(),
            userId: field.column(type.Int()),
            createdAt: field.column(type.DateTime()),
            title: field.column(type.String()).optional(),
          },
        }).sql(({ cols, constraints }) => ({
          indexes: [
            constraints.index([cols.userId, sort(cols.createdAt, { direction: 'desc' })]),
            constraints.index([sort(cols.title, titleOrdering)], { unique: true }),
          ],
        })),
      },
    }),
  );
}

function postIndexes(contract: Contract<SqlStorage>) {
  const namespaces = contract.storage.namespaces;
  return (namespaces['public'] ?? namespaces[UNBOUND_NAMESPACE_ID])?.entries.table?.['Post']
    ?.indexes;
}

function sortedIndexes(contract: Contract<SqlStorage>) {
  return [...(postIndexes(contract) ?? [])]
    .map(({ name, columns, unique }) => ({ name, columns, unique }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function applyContract(driver: Driver, contract: Contract<SqlStorage>) {
  const planResult = planner.plan({
    contract,
    schema: await familyInstance.introspect({ driver }),
    policy: INIT_ADDITIVE_POLICY,
    fromContract: null,
    origin: null,
    statements: [],
    frameworkComponents,
    spaceId: APP_SPACE_ID,
    snapshotsImportPath: '../../snapshots',
  });
  if (planResult.kind !== 'success') throw new Error(JSON.stringify(planResult));
  await createSqlitePrismaTables(driver);
  const applied = await sqliteTarget.createRunner(familyInstance).execute({
    driver,
    perSpaceOptions: [
      {
        space: APP_SPACE_ID,
        plan: planResult.plan,
        migrationEdges: [
          buildFabricatedMigrationEdge({
            currentSignatureStorageHash: planResult.plan.origin?.storageHash,
            destinationStorageHash: planResult.plan.destination.storageHash,
            operationCount: planResult.plan.operations.length,
          }),
        ],
        driver,
        destinationContract: contract,
        policy: INIT_ADDITIVE_POLICY,
        frameworkComponents,
      },
    ],
  });
  if (!applied.ok) throw new Error(JSON.stringify(applied.failure));
}

async function verifyIssues(driver: Driver, contract: Contract<SqlStorage>) {
  const verified = familyInstance.verifySchema({
    contract,
    schema: await familyInstance.introspect({ driver, contract }),
    strict: true,
    frameworkComponents,
  });
  return verified.schema.issues.map((issue) => issue.path.join('/'));
}

async function replannedOperations(driver: Driver, contract: Contract<SqlStorage>) {
  const replanned = planner.plan({
    contract,
    schema: await familyInstance.introspect({ driver, contract }),
    policy: { allowedOperationClasses: ['additive', 'widening', 'destructive'] },
    fromContract: contract,
    origin: planOriginOf(contract),
    statements: [],
    frameworkComponents,
    spaceId: APP_SPACE_ID,
    snapshotsImportPath: '../../snapshots',
  });
  return replanned.kind === 'success' ? replanned.plan.operations.length : replanned;
}

describe('the index ordering example on SQLite', { timeout: timeouts.databaseOperation }, () => {
  it('emits the same storage hash and indexes from the Prisma schema and from TypeScript, which applies, verifies, plans nothing more, and reports its DESC column made ASC by hand', async () => {
    const fromPsl = await emitPsl(exampleSchema('@@index([sort(title, Asc)], unique: true)'));
    if (!fromPsl.ok) throw new Error(JSON.stringify(fromPsl.failure));
    const contract = fromPsl.contract;
    const fromTypeScript = typeScriptContract({ direction: 'asc' });
    const directory = mkdtempSync(join(tmpdir(), 'pn-index-sort-db-'));
    const driver = await sqliteControlDriver.create(join(directory, 'test.db'));
    try {
      await applyContract(driver, contract);
      const applied = {
        indexes: postIndexes(contract)?.map(({ prefix, columns, unique }) => ({
          prefix,
          columns,
          unique,
        })),
        issues: await verifyIssues(driver, contract),
        planAgain: await replannedOperations(driver, contract),
      };
      const ordered = postIndexes(contract)?.find(
        (index) => index.prefix === 'Post_userId_createdAt_idx',
      );
      if (ordered === undefined) throw new Error('the example has no index on userId, createdAt');
      await driver.query(`DROP INDEX "${ordered.name}"`);
      await driver.query(`CREATE INDEX "${ordered.name}" ON "Post" ("userId", "createdAt")`);
      expect({
        typeScript: {
          storageHash: fromTypeScript.storage.storageHash,
          indexes: sortedIndexes(fromTypeScript),
        },
        ...applied,
        madeAscending: await verifyIssues(driver, contract),
      }).toEqual({
        typeScript: { storageHash: contract.storage.storageHash, indexes: sortedIndexes(contract) },
        indexes: [
          {
            prefix: 'Post_title_idx',
            columns: [{ name: 'title', direction: 'asc' }],
            unique: true,
          },
          {
            prefix: 'Post_userId_createdAt_idx',
            columns: ['userId', { name: 'createdAt', direction: 'desc' }],
            unique: false,
          },
        ],
        issues: [],
        planAgain: 0,
        madeAscending: [expect.stringContaining(ordered.name)],
      });
    } finally {
      await driver.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('refuses a nulls placement at contract emit from the Prisma schema, naming db.indexNullsOrder', async () => {
    const emitted = await emitPsl(
      exampleSchema('@@index([sort(title, Asc, nulls: Last)], unique: true)'),
    );
    const failure = JSON.stringify(emitted.ok ? 'emitted' : emitted.failure);
    expect(failure).toContain('PSL_INDEX_NULLS_ORDER_UNSUPPORTED_TARGET');
    expect(failure).toContain('db.indexNullsOrder');
  });

  it('refuses a nulls placement in TypeScript, naming db.indexNullsOrder', () => {
    expect(() => typeScriptContract({ direction: 'asc', nulls: 'last' })).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.INDEX_INVALID',
        message: expect.stringContaining('`db.indexNullsOrder`'),
      }),
    );
  });
});
