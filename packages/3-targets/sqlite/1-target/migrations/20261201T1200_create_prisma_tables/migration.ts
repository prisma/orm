#!/usr/bin/env -S node
/**
 * The first migration of the `_prisma` contract space: Prisma's own tables `prisma_signatures`, `prisma_config` and `prisma_ledger`.
 *
 * Written by hand, because the planner cannot produce column checks or moving rows. Every step is skipped when its result already holds, so it also brings up to date a database a release candidate set up: it moves the rows of the release candidates' `_prisma_marker` into `prisma_signatures` and `prisma_config`, and those of `_prisma_ledger` into `prisma_ledger`, and drops both. Each table's columns are checked before anything changes, so a database whose tables are in another form, or whose table of one of these names is the project's own, stops here unchanged.
 *
 * Its names are written out here, not taken from the target's shared constants, so a later change to those cannot change this migration.
 *
 * Re-emit `ops.json` and `migration.json` after editing, from `packages/3-targets/sqlite/2-adapter`: `pnpm exec tsx ../1-target/migrations/20261201T1200_create_prisma_tables/migration.ts --config prisma-tables.config.ts`.
 */
import { Migration, MigrationCLI, rawSql } from '../../src/exports/migration';

const APPLICATION_SPACE = 'app';
const UPGRADE_INSTRUCTIONS =
  'https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading/app';

type TableName = 'prisma_signatures' | 'prisma_config' | 'prisma_ledger';
type ReleaseCandidateTableName = '_prisma_marker' | '_prisma_ledger';

interface ExpectedColumn {
  readonly name: string;
  readonly type: string;
  readonly notNull: boolean;
}

interface TableForm<Name extends string> {
  readonly name: Name;
  readonly columns: readonly ExpectedColumn[];
}

/** What the release candidates of Prisma 8 created. Only the default of `updated_at` changed across them, from `datetime('now')` to the text the datetime codec writes, and these checks do not read defaults. */
const releaseCandidateTables: readonly TableForm<ReleaseCandidateTableName>[] = [
  {
    name: '_prisma_marker',
    columns: [
      { name: 'space', type: 'TEXT', notNull: true },
      { name: 'core_hash', type: 'TEXT', notNull: true },
      { name: 'profile_hash', type: 'TEXT', notNull: true },
      { name: 'contract_json', type: 'TEXT', notNull: false },
      { name: 'canonical_version', type: 'INTEGER', notNull: false },
      { name: 'updated_at', type: 'TEXT', notNull: true },
      { name: 'app_tag', type: 'TEXT', notNull: false },
      { name: 'meta', type: 'TEXT', notNull: true },
      { name: 'invariants', type: 'TEXT', notNull: true },
    ],
  },
  {
    name: '_prisma_ledger',
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false },
      { name: 'created_at', type: 'TEXT', notNull: true },
      { name: 'space', type: 'TEXT', notNull: true },
      { name: 'migration_name', type: 'TEXT', notNull: true },
      { name: 'migration_hash', type: 'TEXT', notNull: true },
      { name: 'origin_core_hash', type: 'TEXT', notNull: false },
      { name: 'origin_profile_hash', type: 'TEXT', notNull: false },
      { name: 'destination_core_hash', type: 'TEXT', notNull: true },
      { name: 'destination_profile_hash', type: 'TEXT', notNull: false },
      { name: 'contract_json_before', type: 'TEXT', notNull: false },
      { name: 'contract_json_after', type: 'TEXT', notNull: false },
      { name: 'operations', type: 'TEXT', notNull: true },
    ],
  },
];

const tables: ReadonlyArray<TableForm<TableName> & { readonly create: string }> = [
  {
    name: 'prisma_signatures',
    create: `CREATE TABLE IF NOT EXISTS "prisma_signatures" (
  "space" TEXT NOT NULL PRIMARY KEY,
  "core_hash" TEXT NOT NULL,
  "profile_hash" TEXT NOT NULL,
  "invariants" TEXT NOT NULL DEFAULT '[]',
  "signed_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
)`,
    columns: [
      { name: 'space', type: 'TEXT', notNull: true },
      { name: 'core_hash', type: 'TEXT', notNull: true },
      { name: 'profile_hash', type: 'TEXT', notNull: true },
      { name: 'invariants', type: 'TEXT', notNull: true },
      { name: 'signed_at', type: 'TEXT', notNull: true },
    ],
  },
  {
    name: 'prisma_config',
    create: `CREATE TABLE IF NOT EXISTS "prisma_config" (
  "id" INTEGER NOT NULL DEFAULT 1 PRIMARY KEY CONSTRAINT "prisma_config_single_row" CHECK ("id" = 1),
  "policies" TEXT NOT NULL DEFAULT '{}'
)`,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: true },
      { name: 'policies', type: 'TEXT', notNull: true },
    ],
  },
  {
    name: 'prisma_ledger',
    create: `CREATE TABLE IF NOT EXISTS "prisma_ledger" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "space" TEXT NOT NULL,
  "migration_name" TEXT NOT NULL,
  "migration_hash" TEXT NOT NULL,
  "origin_core_hash" TEXT,
  "origin_profile_hash" TEXT,
  "destination_core_hash" TEXT NOT NULL,
  "destination_profile_hash" TEXT,
  "operations" TEXT NOT NULL
)`,
    columns: [
      { name: 'id', type: 'INTEGER', notNull: false },
      { name: 'created_at', type: 'TEXT', notNull: true },
      { name: 'space', type: 'TEXT', notNull: true },
      { name: 'migration_name', type: 'TEXT', notNull: true },
      { name: 'migration_hash', type: 'TEXT', notNull: true },
      { name: 'origin_core_hash', type: 'TEXT', notNull: false },
      { name: 'origin_profile_hash', type: 'TEXT', notNull: false },
      { name: 'destination_core_hash', type: 'TEXT', notNull: true },
      { name: 'destination_profile_hash', type: 'TEXT', notNull: false },
      { name: 'operations', type: 'TEXT', notNull: true },
    ],
  },
];

/** SQLite compares table and column names without regard to the case of ASCII letters, and so does every check here. */
const isTable = `type = 'table' AND name = ?1 COLLATE NOCASE`;
const tableExists = `SELECT EXISTS (SELECT 1 FROM sqlite_master WHERE ${isTable}) AS "result"`;
const tableAbsent = `SELECT NOT EXISTS (SELECT 1 FROM sqlite_master WHERE ${isTable}) AS "result"`;
const absentOrColumnHasForm = `SELECT NOT EXISTS (SELECT 1 FROM sqlite_master WHERE ${isTable})
  OR EXISTS (
    SELECT 1 FROM pragma_table_info(?1)
    WHERE name = ?2 COLLATE NOCASE AND upper(type) = ?3 AND "notnull" = ?4
  ) AS "result"`;
/** `pragma_table_xinfo`, unlike `pragma_table_info`, lists generated columns too, whose values a drop would lose. */
const hasOnlyColumns = `NOT EXISTS (
  SELECT 1 FROM pragma_table_xinfo(?1) WHERE lower(name) NOT IN (SELECT lower(value) FROM json_each(?2))
)`;
/** A table that does not exist has no column, so it passes. */
const absentOrHasOnlyColumns = `SELECT ${hasOnlyColumns} AS "result"`;
/**
 * A view or trigger that names the table, or a trigger on it, which dropping the table would break or drop with it. A name counts only where it stands alone, between characters that cannot be part of a name, so a project's `my_prisma_marker_view` does not count. A table that does not exist passes.
 */
const absentOrNothingNamesTable = `SELECT NOT EXISTS (SELECT 1 FROM sqlite_master WHERE ${isTable})
  OR NOT EXISTS (
    SELECT 1 FROM sqlite_master
    WHERE type IN ('view', 'trigger')
      AND (tbl_name = ?1 COLLATE NOCASE OR ' ' || lower(sql) || ' ' GLOB '*[^a-z0-9_$]' || lower(?1) || '[^a-z0-9_$]*')
  )
  AND NOT EXISTS (
    SELECT 1 FROM sqlite_master m, pragma_foreign_key_list(m.name) f
    WHERE m.type = 'table' AND NOT (m.name = ?1 COLLATE NOCASE) AND f."table" = ?1 COLLATE NOCASE
  ) AS "result"`;
/**
 * Whether `prisma_signatures` has the columns every release of this major reads the `_prisma` space's row through. A later release of this major may add columns and tables, and this migration runs again when a command cannot see the space's row, so it takes such tables as Prisma's in any later form and leaves each table's form to the checks of its columns.
 */
const holdsPrismaSignatures = `(
  SELECT count(*) FROM pragma_table_info('prisma_signatures')
  WHERE (lower(name), upper(type)) IN (VALUES ('space', 'TEXT'), ('core_hash', 'TEXT'), ('profile_hash', 'TEXT'), ('invariants', 'TEXT'))
) = 4`;

const projectTableRename = (table: string): string =>
  `This check runs before the first migration changes anything, so the database is unchanged. If no model maps to the table, rename it with ALTER TABLE "${table}" RENAME TO <other name>, change the code that names it, then run the command again. If a model maps to it, do not rename it by hand, unless the database records no contract signature for the contract space whose model maps to it: rename it through a migration planned and applied with the Prisma release the project used before, as the upgrade instructions at ${UPGRADE_INSTRUCTIONS} say, then upgrade and run the command again.`;

function nullability(column: ExpectedColumn): string {
  return column.notNull ? 'NOT NULL' : 'nullable';
}

function columnNames(table: TableForm<string>): readonly string[] {
  return table.columns.map(({ name }) => name);
}

function columnNamesJson(table: TableForm<string>): string {
  return JSON.stringify(columnNames(table));
}

function checkColumns(
  table: TableForm<TableName | ReleaseCandidateTableName>,
  id: string,
  origin: string,
  otherForm: string,
) {
  return rawSql({
    id,
    label: `Check the columns of table "${table.name}"`,
    operationClass: 'additive',
    target: { id: 'sqlite', details: { objectType: 'table', name: table.name } },
    precheck: table.columns.map((column) => ({
      description: `Table "${table.name}"${origin} must have column "${column.name}" of type ${column.type}, ${nullability(column)}. ${otherForm}`,
      sql: absentOrColumnHasForm,
      params: [table.name, column.name, column.type, column.notNull ? 1 : 0],
    })),
    execute: [],
    postcheck: [],
  });
}

export default class M extends Migration {
  override describe() {
    return {
      from: null,
      to: '739fdda6ebbb590075bafede5d1c4bdeb2072c02da4f2869f9ee630b35ab1f20',
    };
  }

  override get operations() {
    return [
      ...releaseCandidateTables.map((table) =>
        checkColumns(
          table,
          `_prisma.check-release-candidate-columns.${table.name}`,
          ', which the release candidates of Prisma 8 created,',
          'Prisma brings up to date only the tables the release candidates of Prisma 8 created, and leaves a table in another form as it is.',
        ),
      ),
      rawSql({
        id: '_prisma.check-release-candidate-tables',
        label: 'Check that nothing but Prisma uses the tables the release candidates created',
        operationClass: 'additive',
        target: { id: 'sqlite' },
        precheck: [
          {
            description:
              'Table "_prisma_ledger", which the release candidates of Prisma 8 created, must have column "id" as its primary key, and no other key column, in the form that makes it the rowid of the table (INTEGER PRIMARY KEY, not DESC), which holds no NULL, because Prisma copies its rows into "prisma_ledger" with their ids, and a row without an id would be given a new one. Prisma brings up to date only the tables the release candidates of Prisma 8 created, and leaves a table in another form as it is.',
            sql: `SELECT NOT EXISTS (SELECT 1 FROM sqlite_master WHERE ${isTable})
  OR (
    EXISTS (SELECT 1 FROM pragma_table_info(?1) WHERE name = 'id' COLLATE NOCASE AND pk = 1 AND upper(type) = 'INTEGER')
    AND (SELECT count(*) FROM pragma_table_info(?1) WHERE pk > 0) = 1
    AND NOT EXISTS (SELECT 1 FROM pragma_index_list(?1) WHERE origin = 'pk')
  ) AS "result"`,
            params: ['_prisma_ledger'],
          },
          ...releaseCandidateTables.flatMap((table) => [
            {
              description: `Table "${table.name}", which the release candidates of Prisma 8 created, must have no columns but theirs, ${table.columns.map(({ name }) => `"${name}"`).join(', ')}, because Prisma copies its rows into its own tables, which keep only some of those columns, and then drops it, so the data in any other column would be lost. Copy the data of each other column to a table of the project's own, drop the column with ALTER TABLE "${table.name}" DROP COLUMN <column>, then run the command again.`,
              sql: absentOrHasOnlyColumns,
              params: [table.name, columnNamesJson(table)],
              meta: { tableHoldsOnlyColumns: { table: table.name, columns: columnNames(table) } },
            },
            {
              description: `No view, trigger or foreign key of another table may name table "${table.name}", which the release candidates of Prisma 8 created, because Prisma drops it once its rows are moved into its own tables, and SQLite would drop a trigger on it with it and leave a view over it, or a foreign key to it, pointing at nothing. Drop each such view or trigger, then create it again over Prisma's own tables once the command has run; remove each such foreign key, which SQLite does by rebuilding the table without it.`,
              sql: absentOrNothingNamesTable,
              params: [table.name],
              meta: { tableDependents: { table: table.name } },
            },
          ]),
        ],
        execute: [],
        postcheck: [],
      }),
      rawSql({
        id: '_prisma.check-tables-are-prisma-tables',
        label: "Check that the tables of Prisma's names are Prisma's",
        operationClass: 'additive',
        target: { id: 'sqlite' },
        precheck: tables.flatMap((table) => [
          {
            description: `Table "${table.name}" must not be the name of an index or a view, because Prisma keeps its own records in a table of this name, and SQLite gives tables, indexes and views names from one set. SQLite cannot rename an index or a view: drop it, create it again under another name, change every place that names it, then run the command again.`,
            sql: `SELECT NOT EXISTS (SELECT 1 FROM sqlite_master WHERE type IN ('index', 'view') AND name = ?1 COLLATE NOCASE) AS "result"`,
            params: [table.name],
            meta: { tableNameTaken: { table: table.name } },
          },
          {
            description: `Table "${table.name}" must have no columns but Prisma's, ${table.columns.map(({ name }) => `"${name}"`).join(', ')}, because Prisma keeps its own records in a table of this name and never mixes them with a project's own, so a table "${table.name}" with other columns is the project's own. ${projectTableRename(table.name)}`,
            sql: `SELECT ${holdsPrismaSignatures} OR ${hasOnlyColumns} AS "result"`,
            params: [table.name, columnNamesJson(table)],
            meta: { tableHoldsOnlyColumns: { table: table.name, columns: columnNames(table) } },
          },
        ]),
        execute: [],
        postcheck: [],
      }),
      ...tables.map((table) =>
        checkColumns(
          table,
          `_prisma.check-columns.${table.name}`,
          '',
          'This release of Prisma reads and writes this table only in the form it creates.',
        ),
      ),
      ...tables.map((table) =>
        rawSql({
          id: `_prisma.create-table.${table.name}`,
          label: `Create table "${table.name}"`,
          operationClass: 'additive',
          target: { id: 'sqlite', details: { objectType: 'table', name: table.name } },
          precheck: [],
          execute: [{ description: `create table "${table.name}"`, sql: table.create }],
          postcheck: [
            {
              description: `Table "${table.name}" must exist.`,
              sql: tableExists,
              params: [table.name],
            },
          ],
        }),
      ),
      rawSql({
        id: '_prisma.move-marker',
        label: 'Move table "_prisma_marker" into "prisma_signatures" and "prisma_config"',
        operationClass: 'data',
        target: { id: 'sqlite', details: { objectType: 'table', name: '_prisma_marker' } },
        precheck: [],
        execute: [
          {
            description:
              'copy each row of "_prisma_marker" into "prisma_signatures", with its hashes, its invariants and when it was written, in the form the datetime codec writes',
            sql: `INSERT INTO "prisma_signatures" ("space", "core_hash", "profile_hash", "invariants", "signed_at")
SELECT "space", "core_hash", "profile_hash", "invariants",
  coalesce(strftime('%Y-%m-%dT%H:%M:%fZ', "updated_at"), "updated_at")
FROM "_prisma_marker"`,
          },
          {
            description: `copy the policies recorded on the application's row of "_prisma_marker", when it records them, into "prisma_config"; a "meta" that is not JSON is copied as it is, so the policies read as unreadable instead of as the defaults`,
            sql: `INSERT INTO "prisma_config" ("id", "policies")
SELECT 1, CASE WHEN json_valid("meta") THEN "meta" -> '$.policies' ELSE "meta" END
FROM "_prisma_marker"
WHERE "space" = '${APPLICATION_SPACE}'
  AND CASE WHEN json_valid("meta") THEN ("meta" -> '$.policies') IS NOT NULL ELSE 1 END`,
          },
          { description: 'drop table "_prisma_marker"', sql: 'DROP TABLE "_prisma_marker"' },
        ],
        postcheck: [
          {
            description:
              'Table "_prisma_marker" must no longer exist once its rows are moved into "prisma_signatures" and "prisma_config".',
            sql: tableAbsent,
            params: ['_prisma_marker'],
          },
        ],
      }),
      rawSql({
        id: '_prisma.move-ledger',
        label: 'Move table "_prisma_ledger" into "prisma_ledger"',
        operationClass: 'data',
        target: { id: 'sqlite', details: { objectType: 'table', name: '_prisma_ledger' } },
        precheck: [],
        execute: [
          {
            description: 'copy each row of "_prisma_ledger" into "prisma_ledger", in order',
            sql: `INSERT INTO "prisma_ledger" ("id", "created_at", "space", "migration_name", "migration_hash", "origin_core_hash", "origin_profile_hash", "destination_core_hash", "destination_profile_hash", "operations")
SELECT "id", "created_at", "space", "migration_name", "migration_hash", "origin_core_hash", "origin_profile_hash", "destination_core_hash", "destination_profile_hash", "operations"
FROM "_prisma_ledger" ORDER BY "id"`,
          },
          { description: 'drop table "_prisma_ledger"', sql: 'DROP TABLE "_prisma_ledger"' },
        ],
        postcheck: [
          {
            description:
              'Table "_prisma_ledger" must no longer exist once its rows are moved into "prisma_ledger".',
            sql: tableAbsent,
            params: ['_prisma_ledger'],
          },
        ],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
