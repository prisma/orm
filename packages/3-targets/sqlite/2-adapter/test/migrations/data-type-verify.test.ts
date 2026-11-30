/**
 * Verify on SQLite compares the type text a column's data type renders, from the type it is stored
 * as, with the text the catalog reports. Each data type, `sqlite/datetime` and `sqlite/json`
 * included, is created by the planner, read back, and verified; and a
 * database whose integer and JSON defaults were written before their stored form changed still
 * verifies.
 */

import { DatabaseSync } from 'node:sqlite';
import { type ColumnDefault, type Contract, coreHash, profileHash } from '@internal/contract/types';
import type { SqlMigrationPlanOperation } from '@internal/family-sql/control';
import { APP_SPACE_ID } from '@internal/framework-components/control';
import { UNBOUND_NAMESPACE_ID } from '@internal/framework-components/ir';
import { SqlStorage, type StorageColumn } from '@internal/sql-contract/types';
import { createSqliteBuiltinCodecLookup } from '@internal/target-sqlite/codecs';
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

const literal = (value: Extract<ColumnDefault, { kind: 'literal' }>['value']): ColumnDefault => ({
  kind: 'literal',
  value,
});

const columns: Readonly<Record<string, StorageColumn>> = {
  text_col: {
    many: false,
    dataType: 'sqlite/text',
    codecId: 'sqlite/text@1',
    nullable: false,
    default: literal('x'),
  },
  integer_col: {
    many: false,
    dataType: 'sqlite/integer',
    codecId: 'sqlite/integer@1',
    nullable: false,
    default: literal('7'),
  },
  real_col: {
    many: false,
    dataType: 'sqlite/real',
    codecId: 'sqlite/real@1',
    nullable: false,
    default: literal(1.5),
  },
  blob_col: {
    many: false,
    dataType: 'sqlite/blob',
    codecId: 'sqlite/blob@1',
    nullable: true,
    default: literal('6869'),
  },
  character_col: {
    many: false,
    dataType: 'sqlite/character',
    codecId: 'sql/char@1',
    typeParams: { length: 36 },
    nullable: false,
    default: literal('a'),
  },
  character_varying_col: {
    many: false,
    dataType: 'sqlite/character-varying',
    codecId: 'sql/varchar@1',
    typeParams: { length: 255 },
    nullable: false,
    default: literal('b'),
  },
  json_col: {
    many: false,
    dataType: 'sqlite/json',
    codecId: 'sqlite/json@1',
    nullable: false,
    default: literal('{"a":1}'),
  },
  bigint_col: {
    many: false,
    dataType: 'sqlite/integer',
    codecId: 'sqlite/bigint@1',
    nullable: false,
    default: literal('9007199254740993'),
  },
  datetime_col: {
    many: false,
    dataType: 'sqlite/datetime',
    codecId: 'sqlite/datetime@1',
    nullable: false,
    default: literal('2024-01-01T00:00:00.000Z'),
  },
};

const contract: Contract<SqlStorage> = {
  target: 'sqlite',
  targetFamily: 'sql',
  profileHash: profileHash('test'),
  storage: new SqlStorage({
    storageHash: coreHash('data-type-verify'),
    namespaces: {
      [UNBOUND_NAMESPACE_ID]: sqliteCreateNamespace({
        id: UNBOUND_NAMESPACE_ID,
        entries: {
          table: {
            item: {
              columns,
              uniques: [],
              indexes: [],
              foreignKeys: [],
            },
          },
        },
      }),
    },
  }),
  roots: {},
  domain: applicationDomainOf({ models: {} }),
  requiredCapabilities: {},
  extensions: {},
  meta: {},
};

const introspector = createTestSqliteControlAdapter(createSqliteBuiltinCodecLookup());

function documentContractWith(body: StorageColumn): Contract<SqlStorage> {
  return {
    ...contract,
    storage: new SqlStorage({
      storageHash: coreHash('data-type-verify-json'),
      namespaces: {
        [UNBOUND_NAMESPACE_ID]: sqliteCreateNamespace({
          id: UNBOUND_NAMESPACE_ID,
          entries: {
            table: { doc: { columns: { body }, uniques: [], indexes: [], foreignKeys: [] } },
          },
        }),
      },
    }),
  };
}

const documentContract = documentContractWith({
  many: false,
  dataType: 'sqlite/json',
  codecId: 'sqlite/json@1',
  nullable: false,
  default: literal('{"a":1,"b":[1,2]}'),
});

async function verify(driver: ReturnType<typeof createMemoryDriver>) {
  const schema = await introspector.introspect(driver, contract);
  return familyInstance.verifySchema({
    contract,
    schema,
    strict: true,
    frameworkComponents,
  });
}

describe('verify on SQLite, for each data type', () => {
  it('verifies a table the planner created, as the database reports it', async () => {
    const driver = createMemoryDriver();
    try {
      const result = sqliteTargetDescriptor.createPlanner(controlAdapter).plan({
        contract,
        schema: emptySchema,
        policy: { allowedOperationClasses: ['additive'] },
        fromContract: null,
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
      const statements = operations.flatMap((operation) => operation.execute.map(({ sql }) => sql));
      for (const sql of statements) await driver.query(sql);

      expect(statements.join('\n')).toContain('"integer_col" INTEGER NOT NULL DEFAULT 7');
      expect(statements.join('\n')).toContain(
        '"bigint_col" INTEGER NOT NULL DEFAULT 9007199254740993',
      );
      expect(statements.join('\n')).toContain('"json_col" TEXT NOT NULL DEFAULT \'{"a":1}\'');
      expect(statements.join('\n')).toContain(
        '"datetime_col" TEXT NOT NULL DEFAULT \'2024-01-01T00:00:00.000Z\'',
      );

      const schema = await introspector.introspect(driver);
      expect(
        Object.fromEntries(
          Object.entries(schema.tables['item']?.columns ?? {}).map(([name, column]) => [
            name,
            column.typeText,
          ]),
        ),
      ).toEqual({
        text_col: 'text',
        integer_col: 'integer',
        real_col: 'real',
        blob_col: 'blob',
        character_col: 'character',
        character_varying_col: 'character varying',
        json_col: 'text',
        bigint_col: 'integer',
        datetime_col: 'text',
      });
      expect((await verify(driver)).ok).toBe(true);
    } finally {
      await driver.close();
    }
  });

  it('names exactly the column whose type raw SQL changes', async () => {
    const driver = createMemoryDriver();
    try {
      const result = sqliteTargetDescriptor.createPlanner(controlAdapter).plan({
        contract,
        schema: emptySchema,
        policy: { allowedOperationClasses: ['additive'] },
        fromContract: null,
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
        for (const { sql } of operation.execute) await driver.query(sql);
      }
      const [created] = (
        await driver.query<{ sql: string }>(`SELECT sql FROM sqlite_master WHERE name = 'item'`)
      ).rows;
      if (created === undefined) throw new Error('the planner created no table');
      const columnIssues = async () =>
        (await verify(driver)).schema.issues
          .filter((issue) => issue.path[2]?.startsWith('column:') && issue.path.length === 3)
          .map((issue) => issue.path.join('/'));
      expect(await columnIssues()).toEqual([]);

      const misnamed: unknown[] = [];
      for (const name of Object.keys(columns)) {
        const declared = new RegExp(`"${name}" ([A-Z ]+?)(?= NOT NULL| DEFAULT|,|\\n|\\))`);
        const type = declared.exec(created.sql)?.[1];
        if (type === undefined) throw new Error(`no declared type for ${name}`);
        const other = type === 'INTEGER' ? 'TEXT' : 'INTEGER';
        await driver.query('DROP TABLE "item"');
        await driver.query(created.sql.replace(declared, `"${name}" ${other}`));
        const named = await columnIssues();
        if (named.join() !== `database/item/column:${name}`) misnamed.push({ name, other, named });
        await driver.query('DROP TABLE "item"');
        await driver.query(created.sql);
      }
      expect(misnamed).toEqual([]);
    } finally {
      await driver.close();
    }
  });

  it('verifies clean, and plans no operation, for a table declared with other spellings', async () => {
    const driver = createMemoryDriver();
    try {
      await driver.query(`CREATE TABLE "item" (
        "text_col" Text NOT NULL DEFAULT 'x',
        "integer_col" integer NOT NULL DEFAULT 7,
        "real_col" Real NOT NULL DEFAULT 1.5,
        "blob_col" blob DEFAULT X'6869',
        "character_col" Character NOT NULL DEFAULT 'a',
        "character_varying_col" character   VARYING NOT NULL DEFAULT 'b',
        "json_col" text NOT NULL DEFAULT '{"a":1}',
        "bigint_col" Integer NOT NULL DEFAULT 9007199254740993,
        "datetime_col" TEXT NOT NULL DEFAULT '2024-01-01T00:00:00.000Z'
      )`);
      const schema = await introspector.introspect(driver, contract);
      const result = sqliteTargetDescriptor.createPlanner(controlAdapter).plan({
        contract,
        schema,
        policy: { allowedOperationClasses: ['additive', 'widening', 'destructive'] },
        fromContract: null,
        origin: null,
        statements: [],
        frameworkComponents,
        spaceId: APP_SPACE_ID,
        snapshotsImportPath: '../../snapshots',
      });
      if (result.kind !== 'success') throw new Error('expected planner success');
      const operations = await Promise.all(result.plan.operations);
      expect({
        ok: (await verify(driver)).ok,
        operations: operations.map((operation) => operation.id),
      }).toEqual({ ok: true, operations: [] });
    } finally {
      await driver.close();
    }
  });

  it('verifies integer and JSON defaults written in their earlier stored form', async () => {
    const driver = createMemoryDriver();
    try {
      await driver.query(`CREATE TABLE "item" (
        "text_col" TEXT NOT NULL DEFAULT 'x',
        "integer_col" INTEGER NOT NULL DEFAULT 7,
        "real_col" REAL NOT NULL DEFAULT 1.5,
        "blob_col" BLOB DEFAULT X'6869',
        "character_col" CHARACTER NOT NULL DEFAULT 'a',
        "character_varying_col" CHARACTER VARYING NOT NULL DEFAULT 'b',
        "json_col" TEXT NOT NULL DEFAULT '{"a":1}',
        "bigint_col" INTEGER NOT NULL DEFAULT '9007199254740993',
        "datetime_col" TEXT NOT NULL DEFAULT '2024-01-01T00:00:00Z'
      )`);
      expect(await verify(driver)).toMatchObject({ ok: true });
    } finally {
      await driver.close();
    }
  });

  it.each([
    ['keys in another order and extra spaces', `'{ "b" : [1, 2],  "a": 1 }'`, true],
    ['a different value', `'{"a":2,"b":[1,2]}'`, false],
  ])(
    'compares a JSON default written by hand with %s through the codec',
    async (_name, sqlDefault, ok) => {
      const driver = createMemoryDriver();
      try {
        await driver.query(`CREATE TABLE "doc" ("body" TEXT NOT NULL DEFAULT ${sqlDefault})`);
        const result = familyInstance.verifySchema({
          contract: documentContract,
          schema: await introspector.introspect(driver, documentContract),
          strict: true,
          frameworkComponents,
        });
        expect(result.ok).toBe(ok);
      } finally {
        await driver.close();
      }
    },
  );

  it('verifies a JSON null document default against the stored text "null"', async () => {
    const driver = createMemoryDriver();
    try {
      await driver.query(`CREATE TABLE "doc" ("body" TEXT DEFAULT 'null')`);
      const nullDocument = documentContractWith({
        many: false,
        dataType: 'sqlite/json',
        codecId: 'sqlite/json@1',
        nullable: true,
        default: literal('null'),
      });
      const result = familyInstance.verifySchema({
        contract: nullDocument,
        schema: await introspector.introspect(driver, nullDocument),
        strict: true,
        frameworkComponents,
      });
      expect(result.ok).toBe(true);
    } finally {
      await driver.close();
    }
  });
});
