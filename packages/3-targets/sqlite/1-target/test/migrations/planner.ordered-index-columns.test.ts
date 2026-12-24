import { DatabaseSync } from 'node:sqlite';
import type { Contract } from '@internal/contract/types';
import { APP_SPACE_ID } from '@internal/framework-components/control';
import { type IndexInput, type SqlStorage, StorageTable } from '@internal/sql-contract/types';
import type { IndexColumn } from '@internal/sql-schema-ir/naming';
import { SqlSchemaIR } from '@internal/sql-schema-ir/types';
import { workspaceMigrationModule } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { sqliteContractToSchema } from '../../src/core/migrations/diff-database-schema';
import { createSqliteMigrationPlanner } from '../../src/core/migrations/planner';
import { sqliteTestComponents, sqliteTestTypes } from '../sqlite-test-types';
import { contractOf, stubLowerer } from './rename-table-fixtures';

const ORDERED: readonly IndexColumn[] = [
  'a',
  { name: 'b', direction: 'desc' },
  { name: 'c', direction: 'asc' },
];

const integer = { dataType: 'sqlite/integer', codecId: 'sqlite/integer@1', nullable: false };

function exactIndex(name: string, columns: readonly IndexColumn[], unique = false): IndexInput {
  return {
    columns,
    naming: { kind: 'exact', name },
    where: undefined,
    unique,
    type: undefined,
    options: undefined,
  };
}

function item(
  indexes: readonly IndexInput[],
  cDefault?: { readonly kind: 'literal'; readonly value: number },
): StorageTable {
  return new StorageTable({
    columns: {
      id: integer,
      a: integer,
      b: integer,
      c: cDefault === undefined ? integer : { ...integer, default: cDefault },
    },
    primaryKey: { columns: ['id'] },
    uniques: [],
    indexes,
    foreignKeys: [],
  });
}

function withItem(seed: string, table: StorageTable): Contract<SqlStorage> {
  return contractOf('UserProfile', {}, seed.repeat(64), { item: table });
}

function plan(schema: SqlSchemaIR, to: Contract<SqlStorage>) {
  const result = createSqliteMigrationPlanner(stubLowerer).plan({
    contract: to,
    schema,
    policy: { allowedOperationClasses: ['additive', 'widening', 'destructive'] },
    fromContract: null,
    origin: null,
    statements: [],
    frameworkComponents: sqliteTestComponents,
    spaceId: APP_SPACE_ID,
    snapshotsImportPath: '../../snapshots',
  });
  if (result.kind !== 'success') throw new Error(JSON.stringify(result.conflicts));
  return result.plan;
}

async function statements(planned: ReturnType<typeof plan>): Promise<string[]> {
  return (await Promise.all(planned.operations)).flatMap((op) =>
    op.execute.map((step) => step.sql),
  );
}

const ORDERED_SQL = 'CREATE INDEX "item_abc_idx" ON "item" ("a", "b" DESC, "c" ASC)';
const UNIQUE_SQL = 'CREATE UNIQUE INDEX "item_abc_idx" ON "item" ("a", "b" DESC, "c" ASC)';
const ITEM_DDL =
  'CREATE TABLE "item" ("id" INTEGER PRIMARY KEY, "a" INTEGER, "b" INTEGER, "c" INTEGER)';

describe('SQLite planner with ordered index columns', () => {
  const ordered = withItem('b', item([exactIndex('item_abc_idx', ORDERED)]));

  it('creates the index with a new table', async () => {
    const sql = await statements(plan(new SqlSchemaIR({ tables: {} }), ordered));
    expect(sql.filter((statement) => statement.includes('"item_abc_idx"'))).toEqual([ORDERED_SQL]);
  });

  it('adds the index to an existing table, and SQLite stores it as written', async () => {
    const planned = plan(sqliteContractToSchema(withItem('a', item([])), sqliteTestTypes), ordered);
    const sql = await statements(planned);
    const db = new DatabaseSync(':memory:');
    try {
      db.exec(ITEM_DDL);
      for (const statement of sql) db.exec(statement);
      expect({
        sql,
        stored: db.prepare(`SELECT sql FROM sqlite_master WHERE name = 'item_abc_idx'`).get(),
        source: compact(planned.renderTypeScript(workspaceMigrationModule.sqlite)).includes(
          'this.createIndex({table:"item",index:"item_abc_idx",columns:["a",{name:"b",direction:"desc"},{name:"c",direction:"asc"}]})',
        ),
      }).toEqual({ sql: [ORDERED_SQL], stored: { sql: ORDERED_SQL }, source: true });
    } finally {
      db.close();
    }
  });

  it('creates the index again when it recreates the table', async () => {
    const planned = plan(
      sqliteContractToSchema(
        withItem('a', item([exactIndex('item_abc_idx', ORDERED)])),
        sqliteTestTypes,
      ),
      withItem('b', item([exactIndex('item_abc_idx', ORDERED)], { kind: 'literal', value: 0 })),
    );
    expect({
      sql: (await statements(planned)).includes(ORDERED_SQL),
      source: compact(planned.renderTypeScript(workspaceMigrationModule.sqlite)).includes(
        'indexes:[{name:"item_abc_idx",columns:["a",{name:"b",direction:"desc"},{name:"c",direction:"asc"}]}]',
      ),
    }).toEqual({ sql: true, source: true });
  });

  it('replaces an index whose new name differs only in case with the ordered one', async () => {
    const planned = plan(
      sqliteContractToSchema(withItem('a', item([exactIndex('item_idx', ['a'])])), sqliteTestTypes),
      withItem('b', item([exactIndex('Item_Idx', ORDERED)])),
    );
    const sql = await statements(planned);
    const db = new DatabaseSync(':memory:');
    try {
      db.exec(ITEM_DDL);
      db.exec('CREATE INDEX "item_idx" ON "item" ("a")');
      for (const statement of sql) db.exec(statement);
      expect(
        db.prepare(`SELECT name, sql FROM sqlite_master WHERE type = 'index' ORDER BY name`).all(),
      ).toEqual([
        { name: 'Item_Idx', sql: 'CREATE INDEX "Item_Idx" ON "item" ("a", "b" DESC, "c" ASC)' },
      ]);
    } finally {
      db.close();
    }
  });

  it('refuses an index column that orders nulls while it plans', () => {
    expect(() =>
      plan(
        sqliteContractToSchema(withItem('a', item([])), sqliteTestTypes),
        withItem('b', item([exactIndex('item_a_idx', [{ name: 'a', nulls: 'first' }])])),
      ),
    ).toThrow(
      'Index "item_a_idx" orders nulls in column "a", but SQLite cannot order nulls in an index.',
    );
  });
});

describe('SQLite planner with a unique ordered index', () => {
  const unique = withItem('b', item([exactIndex('item_abc_idx', ORDERED, true)]));

  it('creates a unique index that refuses a duplicate row and passes its postcheck', async () => {
    const planned = plan(sqliteContractToSchema(withItem('a', item([])), sqliteTestTypes), unique);
    const operations = await Promise.all(planned.operations);
    const db = new DatabaseSync(':memory:');
    try {
      db.exec(ITEM_DDL);
      for (const op of operations) for (const step of op.execute) db.exec(step.sql);
      const definition = operations
        .flatMap((op) => op.postcheck)
        .find((check) => check.description.includes('covers'));
      expect({
        sql: operations.flatMap((op) => op.execute.map((step) => step.sql)),
        postcheck: Object.values(db.prepare(definition?.sql ?? 'SELECT 0').get() ?? {}),
        source: compact(planned.renderTypeScript(workspaceMigrationModule.sqlite)).includes(
          'this.createIndex({table:"item",index:"item_abc_idx",columns:["a",{name:"b",direction:"desc"},{name:"c",direction:"asc"}],unique:true})',
        ),
      }).toEqual({ sql: [UNIQUE_SQL], postcheck: [1], source: true });
      db.exec('INSERT INTO "item" ("id", "a", "b", "c") VALUES (1, 1, 1, 1)');
      expect(() => db.exec('INSERT INTO "item" ("id", "a", "b", "c") VALUES (2, 1, 1, 1)')).toThrow(
        'UNIQUE constraint failed',
      );
    } finally {
      db.close();
    }
  });

  it('refuses an index with operator classes, naming the index', () => {
    const index: IndexInput = {
      naming: { kind: 'exact', name: 'item_a_idx' },
      columns: ['a'],
      opclasses: { a: 'text_pattern_ops' },
      where: undefined,
      unique: false,
      type: undefined,
      options: undefined,
    };
    expect(() => sqliteContractToSchema(withItem('a', item([index])), sqliteTestTypes)).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.INDEX_INVALID',
        message: 'Index "item_a_idx" on table "item" states operator classes, but SQLite has none.',
        meta: { index: 'item_a_idx', opclasses: { a: 'text_pattern_ops' } },
      }),
    );
  });

  it('creates the unique index again when it recreates the table', async () => {
    const planned = plan(
      sqliteContractToSchema(
        withItem('a', item([exactIndex('item_abc_idx', ORDERED, true)])),
        sqliteTestTypes,
      ),
      withItem(
        'b',
        item([exactIndex('item_abc_idx', ORDERED, true)], { kind: 'literal', value: 0 }),
      ),
    );
    expect({
      sql: (await statements(planned)).includes(UNIQUE_SQL),
      source: compact(planned.renderTypeScript(workspaceMigrationModule.sqlite)).includes(
        'indexes:[{name:"item_abc_idx",columns:["a",{name:"b",direction:"desc"},{name:"c",direction:"asc"}],unique:true}]',
      ),
    }).toEqual({ sql: true, source: true });
  });

  it('keeps the index unique when it replaces an index whose name differs only in case', async () => {
    const planned = plan(
      sqliteContractToSchema(
        withItem('a', item([exactIndex('item_idx', ['a'], true)])),
        sqliteTestTypes,
      ),
      withItem('b', item([exactIndex('Item_Idx', ORDERED, true)])),
    );
    expect(await statements(planned)).toContain(
      'CREATE UNIQUE INDEX "Item_Idx" ON "item" ("a", "b" DESC, "c" ASC)',
    );
  });
});

function compact(source: string): string {
  return source.replace(/\s+/g, '').replace(/,(?=[\]}])/g, '');
}
