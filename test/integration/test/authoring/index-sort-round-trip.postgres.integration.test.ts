import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import postgresAdapter from '@internal/adapter-postgres/control';
import { type Contract, UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import postgresControlDriver from '@internal/driver-postgres/control';
import sql from '@internal/family-sql/control';
import { INIT_ADDITIVE_POLICY } from '@internal/family-sql/test';
import {
  APP_SPACE_ID,
  createControlStack,
  planOriginOf,
} from '@internal/framework-components/control';
import { buildFabricatedMigrationEdge } from '@internal/migration-tools/aggregate-planning';
import { defineConfig } from '@internal/postgres/config';
import {
  defineContract,
  postgres18,
  postgresDriver,
  sort,
} from '@internal/postgres/contract-builder';
import { createPostgresControlClient } from '@internal/postgres/control';
import type { SqlStorage } from '@internal/sql-contract/types';
import postgres from '@internal/target-postgres/control';
import { createDevDatabase, timeouts } from '@repo/test-utils';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { createPrismaTables } from '../postgres-bootstrap';
import { postgresFrameworkComponents } from '../scalar-lists/psl-list-authoring';

const controlStack = createControlStack({
  family: sql,
  target: postgres,
  adapter: postgresAdapter,
  driver: postgresControlDriver,
  extensions: [],
});
const familyInstance = sql.create(controlStack);
const planner = postgres.createPlanner(postgresAdapter.create(controlStack));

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
    contract: { path, requiredCapabilities: [...postgres18, ...postgresDriver] },
  });
  if (contract?.typesModule === undefined) throw new Error('defineConfig set no contract types');
  const client = createPostgresControlClient();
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
          contract: postgres.contractSerializer.deserializeContract(
            JSON.parse(result.value.contractJson),
          ) as Contract<SqlStorage>,
        }
      : { ok: false as const, failure: result.failure };
  } finally {
    await client.close();
    rmSync(directory, { recursive: true, force: true });
  }
}

const fromTypeScript = defineContract(
  { requiredCapabilities: [...postgres18, ...postgresDriver] },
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
          constraints.index([sort(cols.title, { direction: 'asc', nulls: 'last' })], {
            unique: true,
          }),
        ],
      })),
    },
  }),
);

function sortedIndexes(contract: Contract<SqlStorage>) {
  return [...(postIndexes(contract) ?? [])]
    .map(({ name, columns, unique }) => ({ name, columns, unique }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function postIndexes(contract: Contract<SqlStorage>) {
  const namespaces = contract.storage.namespaces;
  return (namespaces['public'] ?? namespaces[UNBOUND_NAMESPACE_ID])?.entries.table?.['Post']
    ?.indexes;
}

async function applyContract(
  driver: Awaited<ReturnType<typeof postgresControlDriver.create>>,
  contract: Contract<SqlStorage>,
) {
  const planResult = planner.plan({
    contract,
    schema: await familyInstance.introspect({ driver }),
    policy: INIT_ADDITIVE_POLICY,
    fromContract: null,
    origin: null,
    statements: [],
    frameworkComponents: postgresFrameworkComponents,
    spaceId: APP_SPACE_ID,
    snapshotsImportPath: '../../snapshots',
  });
  if (planResult.kind !== 'success') throw new Error(JSON.stringify(planResult));
  await createPrismaTables(driver);
  const applied = await postgres.createRunner(familyInstance).execute({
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
        frameworkComponents: postgresFrameworkComponents,
      },
    ],
  });
  if (!applied.ok) throw new Error(JSON.stringify(applied.failure));
}

async function verifyIssues(
  driver: Awaited<ReturnType<typeof postgresControlDriver.create>>,
  contract: Contract<SqlStorage>,
) {
  const verified = familyInstance.verifySchema({
    contract,
    schema: await familyInstance.introspect({ driver, contract }),
    strict: true,
    frameworkComponents: postgresFrameworkComponents,
  });
  return verified.schema.issues.map((issue) => issue.path.join('/'));
}

async function replannedOperations(
  driver: Awaited<ReturnType<typeof postgresControlDriver.create>>,
  contract: Contract<SqlStorage>,
) {
  const replanned = planner.plan({
    contract,
    schema: await familyInstance.introspect({ driver, contract }),
    policy: { allowedOperationClasses: ['additive', 'widening', 'destructive'] },
    fromContract: contract,
    origin: planOriginOf(contract),
    statements: [],
    frameworkComponents: postgresFrameworkComponents,
    spaceId: APP_SPACE_ID,
    snapshotsImportPath: '../../snapshots',
  });
  return replanned.kind === 'success' ? replanned.plan.operations.length : replanned;
}

describe('the index ordering example on PostgreSQL', {
  timeout: timeouts.databaseOperation,
}, () => {
  it('emits the same storage hash and indexes from the Prisma schema and from TypeScript, which applies, verifies, plans nothing more, and reports its DESC column made ASC by hand', async () => {
    const fromPsl = await emitPsl(
      exampleSchema('@@index([sort(title, Asc, nulls: Last)], unique: true)'),
    );
    if (!fromPsl.ok) throw new Error(JSON.stringify(fromPsl.failure));
    const contract = fromPsl.contract;
    const database = await createDevDatabase();
    const driver = await postgresControlDriver.create(database.connectionString);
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
            columns: [{ name: 'title', direction: 'asc', nulls: 'last' }],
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
      await database.close();
    }
  });

  it('refuses sort on an index type without column order, at contract emit', async () => {
    const emitted = await emitPsl(exampleSchema('@@index([sort(title, Desc)], type: "gin")'));
    expect(emitted.ok ? 'emitted' : emitted.failure).toMatchObject({
      summary: expect.stringContaining('of type "gin" orders the column "title"'),
      meta: { code: 'CONTRACT.INDEX_INVALID', indexType: 'gin', column: 'title' },
    });
  });

  it.each([
    ['@@unique', '@@unique([sort(title, Desc)])', 'title'],
    ['@@id', '@@id([sort(id, Desc)])', 'id'],
  ])(
    'refuses sort in %s at contract emit, pointing to a unique @@index',
    async (_label, attribute, fieldName) => {
      const schema = exampleSchema(attribute);
      const emitted = await emitPsl(
        attribute.startsWith('@@id') ? schema.replace('Int      @id', 'Int') : schema,
      );
      expect(JSON.stringify(emitted.ok ? 'emitted' : emitted.failure)).toContain(
        'PSL_CONSTRAINT_SORT_UNSUPPORTED',
      );
      expect(JSON.stringify(emitted.ok ? 'emitted' : emitted.failure)).toContain(
        `@@index([sort(${fieldName}, Desc)], unique: true)`,
      );
    },
  );
});
