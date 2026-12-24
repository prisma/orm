import { DatabaseSync } from 'node:sqlite';
import {
  type Contract,
  coreHash,
  profileHash,
  UNBOUND_NAMESPACE_ID,
} from '@internal/contract/types';
import type { SqlMigrationPlanOperation } from '@internal/family-sql/control';
import { APP_SPACE_ID } from '@internal/framework-components/control';
import { SqlStorage, type StorageColumn } from '@internal/sql-contract/types';
import type { SqlSchemaIR } from '@internal/sql-schema-ir/types';
import { sqliteCreateNamespace } from '@internal/target-sqlite/types';
import { applicationDomainOf } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { createTestSqliteControlAdapter } from '../helpers/test-control-adapter';
import {
  controlAdapter,
  emptySchema,
  familyInstance,
  frameworkComponents,
  sqliteTargetDescriptor,
} from './fixtures/runner-fixtures';

function createMemoryDriver() {
  const db = new DatabaseSync(':memory:');
  return {
    familyId: 'sql' as const,
    targetId: 'sqlite' as const,
    async query<Row = Record<string, unknown>>(sql: string, params?: readonly unknown[]) {
      const rows = db.prepare(sql).all(...((params ?? []) as Array<string | number | null>));
      return { rows: rows as Row[] };
    },
    async close() {
      db.close();
    },
  };
}

const raw = (sql: string): StorageColumn => ({
  many: false,
  dataType: 'sql/raw',
  codecId: 'sql/raw@1',
  typeParams: { sql },
  nullable: true,
});

function contractOf(columns: Record<string, StorageColumn>): Contract<SqlStorage> {
  return {
    target: 'sqlite',
    targetFamily: 'sql',
    profileHash: profileHash('raw-column-verify'),
    storage: new SqlStorage({
      storageHash: coreHash(JSON.stringify(columns)),
      namespaces: {
        [UNBOUND_NAMESPACE_ID]: sqliteCreateNamespace({
          id: UNBOUND_NAMESPACE_ID,
          entries: {
            table: { item: { columns, uniques: [], indexes: [], foreignKeys: [] } },
          },
        }),
      },
    }),
    roots: {},
    domain: applicationDomainOf({ models: {} }),
    requiredCapabilities: [],
    extensions: {},
    meta: {},
  };
}

const introspector = createTestSqliteControlAdapter();

/** Plans `to` from `from`, an empty database when null, applies the plan, and gives the ids of its operations. */
async function migrate(
  driver: ReturnType<typeof createMemoryDriver>,
  from: Contract<SqlStorage> | null,
  to: Contract<SqlStorage>,
): Promise<readonly string[]> {
  const result = sqliteTargetDescriptor.createPlanner(controlAdapter).plan({
    contract: to,
    schema:
      from === null
        ? emptySchema
        : (sqliteTargetDescriptor.migrations.contractToSchema(
            from,
            frameworkComponents,
          ) as SqlSchemaIR),
    policy: { allowedOperationClasses: ['additive', 'widening', 'destructive'] },
    fromContract: from,
    origin: null,
    statements: [],
    frameworkComponents,
    spaceId: APP_SPACE_ID,
    snapshotsImportPath: '../../snapshots',
  });
  if (result.kind !== 'success') throw new Error('expected planner success');
  const operations = (await Promise.all(
    result.plan.operations,
  )) as SqlMigrationPlanOperation<unknown>[];
  for (const operation of operations) {
    for (const { sql, params } of operation.execute) await driver.query(sql, params);
  }
  return operations.map((operation) => operation.id);
}

describe('a raw column on SQLite', () => {
  it('is created with its text as written, and verifies with no findings', async () => {
    const driver = createMemoryDriver();
    try {
      const contract = contractOf({ shape: raw('circle'), label: raw('character varying(10)') });
      await migrate(driver, null, contract);

      const schema = await introspector.introspect(driver);
      const verified = familyInstance.verifySchema({
        contract,
        schema,
        strict: true,
        frameworkComponents,
      });

      expect({
        reported: Object.fromEntries(
          Object.entries(schema.tables['item']?.columns ?? {}).map(([name, column]) => [
            name,
            column.reportedType?.text,
          ]),
        ),
        issues: verified.schema.issues,
      }).toEqual({
        reported: { shape: 'circle', label: 'character varying(10)' },
        issues: [],
      });
    } finally {
      await driver.close();
    }
  });

  const varchar: StorageColumn = {
    many: false,
    dataType: 'sqlite/character-varying',
    codecId: 'sql/varchar@1',
    nullable: true,
  };

  it.each([
    {
      change: 'a varchar type to its declared text',
      from: varchar,
      to: raw('CHARACTER VARYING'),
      planned: [],
    },
    {
      change: 'the declared text of a varchar type to the type',
      from: raw('CHARACTER VARYING'),
      to: varchar,
      planned: [],
    },
    {
      change: 'a varchar type to its text in lower case, which SQLite reports as another type',
      from: varchar,
      to: raw('character varying'),
      planned: ['recreateTable.item'],
    },
  ])(
    'changes from $change with a plan the database verifies after',
    async ({ from, to, planned }) => {
      const driver = createMemoryDriver();
      try {
        await migrate(driver, null, contractOf({ size: from }));
        const operations = await migrate(
          driver,
          contractOf({ size: from }),
          contractOf({ size: to }),
        );
        const verified = familyInstance.verifySchema({
          contract: contractOf({ size: to }),
          schema: await introspector.introspect(driver),
          strict: true,
          frameworkComponents,
        });

        expect({ operations, issues: verified.schema.issues }).toEqual({
          operations: planned,
          issues: [],
        });
      } finally {
        await driver.close();
      }
    },
  );

  it('reports a type the database declares differently', async () => {
    const driver = createMemoryDriver();
    try {
      await driver.query('CREATE TABLE "item" ("shape" CIRCLE)');
      const schema = await introspector.introspect(driver);
      const verified = familyInstance.verifySchema({
        contract: contractOf({ shape: raw('circle') }),
        schema,
        strict: true,
        frameworkComponents,
      });

      expect(verified.schema.issues.map((issue) => issue.explanation)).toEqual([
        {
          text: 'The column type is "circle", but the database reports "CIRCLE". A type named by its catalog text is compared with the text the database reports, exactly.',
          cause: 'differs',
        },
      ]);
    } finally {
      await driver.close();
    }
  });
});
