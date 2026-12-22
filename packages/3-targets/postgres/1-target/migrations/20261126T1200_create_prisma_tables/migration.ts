#!/usr/bin/env -S node
/**
 * The first migration of the `_prisma` contract space: Prisma's own tables in the `prisma` schema.
 *
 * Written by hand, because the planner cannot produce a conditional rename, column checks or moving rows. Every step is skipped when its result already holds, so it also brings up to date a database a release candidate set up, whose tables are in the schema `prisma_contract`: it renames that schema to `prisma`, then moves the rows of the release candidates' `marker` table into `signatures` and `config` and drops it. Each table's columns are checked, in the old schema before the rename and in `prisma` after it, so a database whose tables are in another form, such as one from before the release candidates, stops here unchanged.
 *
 * Its names are written out here, not taken from the target's shared constants, so a later change to those cannot change this migration.
 *
 * Re-emit `ops.json` and `migration.json` after editing, from `packages/3-targets/postgres/2-adapter`: `pnpm exec tsx ../1-target/migrations/20261126T1200_create_prisma_tables/migration.ts --config prisma-tables.config.ts`.
 */
import { Migration, MigrationCLI, rawSql } from '../../src/exports/migration';

const SCHEMA = 'prisma';
const RELEASE_CANDIDATE_SCHEMA = 'prisma_contract';
const APPLICATION_SPACE = 'app';
const UPGRADE_INSTRUCTIONS =
  'https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading/app';

const projectSchemaRename = `This check runs before the first migration changes anything, so the database is unchanged. If no model maps to a table in the schema, rename it with ALTER SCHEMA "${SCHEMA}" RENAME TO <other schema>, change the code that names it, then run the command again. If a model maps to a table in it, do not rename it by hand, unless the database records no contract signature for the contract space whose model maps to it: rename it through a migration planned and applied with the Prisma release the project used before, as the upgrade instructions at ${UPGRADE_INSTRUCTIONS} say, then upgrade and run the command again.`;

type TableName = 'signatures' | 'config' | 'ledger' | 'contract';
type ReleaseCandidateTableName = 'marker' | 'ledger' | 'contract';

function qualified(table: TableName | ReleaseCandidateTableName, schema: string = SCHEMA): string {
  return `"${schema}"."${table}"`;
}

interface ExpectedColumn {
  readonly name: string;
  readonly type: string;
  readonly notNull: boolean;
}

interface TableForm<Name extends string> {
  readonly name: Name;
  readonly columns: readonly ExpectedColumn[];
}

const ledgerColumns: readonly ExpectedColumn[] = [
  { name: 'id', type: 'bigint', notNull: true },
  { name: 'created_at', type: 'timestamp with time zone', notNull: true },
  { name: 'space', type: 'text', notNull: true },
  { name: 'migration_name', type: 'text', notNull: true },
  { name: 'migration_hash', type: 'text', notNull: true },
  { name: 'origin_core_hash', type: 'text', notNull: false },
  { name: 'origin_profile_hash', type: 'text', notNull: false },
  { name: 'destination_core_hash', type: 'text', notNull: true },
  { name: 'destination_profile_hash', type: 'text', notNull: false },
  { name: 'operations', type: 'jsonb', notNull: true },
];

const contractColumns: readonly ExpectedColumn[] = [
  { name: 'core_hash', type: 'text', notNull: true },
  { name: 'created_at', type: 'timestamp with time zone', notNull: true },
  { name: 'contract_json', type: 'jsonb', notNull: true },
];

const releaseCandidateMarker: TableForm<'marker'> = {
  name: 'marker',
  columns: [
    { name: 'space', type: 'text', notNull: true },
    { name: 'core_hash', type: 'text', notNull: true },
    { name: 'profile_hash', type: 'text', notNull: true },
    { name: 'contract_json', type: 'jsonb', notNull: false },
    { name: 'canonical_version', type: 'integer', notNull: false },
    { name: 'updated_at', type: 'timestamp with time zone', notNull: true },
    { name: 'app_tag', type: 'text', notNull: false },
    { name: 'meta', type: 'jsonb', notNull: true },
    { name: 'invariants', type: 'text[]', notNull: true },
  ],
};

/** The tables the release candidates of Prisma 8 created in `prisma_contract`. */
const releaseCandidateTables: readonly TableForm<ReleaseCandidateTableName>[] = [
  releaseCandidateMarker,
  { name: 'ledger', columns: ledgerColumns },
  { name: 'contract', columns: contractColumns },
];

const tables: ReadonlyArray<TableForm<TableName> & { readonly create: string }> = [
  {
    name: 'signatures',
    create: `CREATE TABLE IF NOT EXISTS ${qualified('signatures')} (
  "space" text NOT NULL PRIMARY KEY,
  "core_hash" text NOT NULL,
  "profile_hash" text NOT NULL,
  "invariants" text[] DEFAULT '{}'::text[] NOT NULL,
  "signed_at" timestamptz DEFAULT (now()) NOT NULL
)`,
    columns: [
      { name: 'space', type: 'text', notNull: true },
      { name: 'core_hash', type: 'text', notNull: true },
      { name: 'profile_hash', type: 'text', notNull: true },
      { name: 'invariants', type: 'text[]', notNull: true },
      { name: 'signed_at', type: 'timestamp with time zone', notNull: true },
    ],
  },
  {
    name: 'config',
    create: `CREATE TABLE IF NOT EXISTS ${qualified('config')} (
  "id" boolean DEFAULT true NOT NULL PRIMARY KEY,
  "policies" jsonb DEFAULT '{}'::jsonb NOT NULL,
  CONSTRAINT "config_single_row" CHECK ("id")
)`,
    columns: [
      { name: 'id', type: 'boolean', notNull: true },
      { name: 'policies', type: 'jsonb', notNull: true },
    ],
  },
  {
    name: 'ledger',
    create: `CREATE TABLE IF NOT EXISTS ${qualified('ledger')} (
  "id" bigserial PRIMARY KEY,
  "created_at" timestamptz DEFAULT (now()) NOT NULL,
  "space" text NOT NULL,
  "migration_name" text NOT NULL,
  "migration_hash" text NOT NULL,
  "origin_core_hash" text,
  "origin_profile_hash" text,
  "destination_core_hash" text NOT NULL,
  "destination_profile_hash" text,
  "operations" jsonb NOT NULL
)`,
    columns: ledgerColumns,
  },
  {
    name: 'contract',
    create: `CREATE TABLE IF NOT EXISTS ${qualified('contract')} (
  "core_hash" text NOT NULL PRIMARY KEY,
  "created_at" timestamptz DEFAULT (now()) NOT NULL,
  "contract_json" jsonb NOT NULL
)`,
    columns: contractColumns,
  },
];

const schemaExists = 'SELECT to_regnamespace($1) IS NOT NULL AS "result"';
const schemaAbsent = 'SELECT to_regnamespace($1) IS NULL AS "result"';
/** `DROP SCHEMA` without `CASCADE` refuses exactly when an object depends normally on the schema, which every object in it does. */
const schemaAbsentOrEmpty = `SELECT to_regnamespace($1) IS NULL OR NOT EXISTS (
  SELECT 1 FROM pg_depend
  WHERE refclassid = 'pg_namespace'::regclass AND refobjid = to_regnamespace($1) AND deptype = 'n'
) AS "result"`;
const tableExists = 'SELECT to_regclass($1) IS NOT NULL AS "result"';
const tableAbsent = 'SELECT to_regclass($1) IS NULL AS "result"';
/** Reads only the catalogues, which need no privilege on the schema, so a role that cannot use the schema still gets this check's answer. */
const absentOrColumnHasForm = `WITH "table" AS (
  SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = $1 AND c.relname = $2
)
SELECT NOT EXISTS (SELECT 1 FROM "table") OR EXISTS (
  SELECT 1 FROM pg_attribute a JOIN "table" t ON a.attrelid = t.oid
  WHERE a.attname = $3 AND NOT a.attisdropped
    AND format_type(a.atttypid, a.atttypmod) = $4 AND a.attnotnull = $5
) AS "result"`;
/** `ALTER SCHEMA … RENAME` and `DROP SCHEMA` need the privileges of the schema's owner, and `ALTER TABLE` those of the table's owner; a superuser has them. A schema or table that does not exist passes. */
const isSuperuser = '(SELECT rolsuper FROM pg_roles WHERE rolname = current_user)';
const absentOrHasSchemaOwnerPrivileges = `SELECT ${isSuperuser} OR NOT EXISTS (
  SELECT 1 FROM pg_namespace
  WHERE nspname = $1 AND NOT pg_has_role(current_user, nspowner, 'USAGE')
) AS "result"`;
const absentOrHasTableOwnerPrivileges = `SELECT ${isSuperuser} OR NOT EXISTS (
  SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = $1 AND c.relname = $2 AND NOT pg_has_role(current_user, c.relowner, 'USAGE')
) AS "result"`;
/** `DROP TABLE` without `CASCADE` refuses exactly when an object outside the table depends normally on it, on its row type or on the array type of its rows. Reads only the catalogues, like the checks of ownership. */
const absentOrNothingDependsOnTable = `WITH "table" AS (
  SELECT c.oid, c.reltype, t.typarray
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_type t ON t.oid = c.reltype
  WHERE n.nspname = $1 AND c.relname = $2
)
SELECT NOT EXISTS (
  SELECT 1 FROM pg_depend d JOIN "table" t
    ON (d.refclassid = 'pg_class'::regclass AND d.refobjid = t.oid)
    OR (d.refclassid = 'pg_type'::regclass AND d.refobjid IN (t.reltype, t.typarray))
  WHERE d.deptype = 'n' AND NOT (d.classid = 'pg_class'::regclass AND d.objid = t.oid)
) AS "result"`;
/** Row-level security filters a read without an error, so a copy would move only the rows it shows and the drop would lose the rest. A superuser or a role with BYPASSRLS is not filtered, nor is the table's owner unless the table forces it. */
function rowSecurityHidesNoRow(schema: string, table: string): string {
  return `${isSuperuser}
  OR (SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user)
  OR NOT EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = ${schema} AND c.relname = ${table} AND c.relrowsecurity
      AND (c.relforcerowsecurity OR NOT pg_has_role(current_user, c.relowner, 'USAGE'))
  )`;
}
const absentOrRowSecurityHidesNoRow = `SELECT ${rowSecurityHidesNoRow('$1', '$2')} AS "result"`;
const mayCreateInDatabase = `SELECT ${isSuperuser}
  OR has_database_privilege(current_database(), 'CREATE') AS "result"`;

/** The tables that may be in `prisma` while it is not yet Prisma's, each in the one form Prisma gives it: its own tables in the form this migration creates, and the release candidates' marker, which a rename has brought into `prisma` before its rows are moved. */
const tablesPrismaKeepsInItsSchema: readonly TableForm<TableName | ReleaseCandidateTableName>[] = [
  ...tables,
  releaseCandidateMarker,
];

/** A table a schema may hold: with exactly its columns, or in any form when it lists none, its form then left to the checks of its columns. */
interface AllowedTable {
  readonly name: string;
  readonly columns?: readonly ExpectedColumn[];
}

/** The release candidates' tables in `prisma_contract` in any form, since a project may have added a column to one, which the checks of their columns accept. A column added to `marker` is refused by a check of its own, since this migration drops `marker`. */
const releaseCandidateTablesInAnyForm: readonly AllowedTable[] = releaseCandidateTables.map(
  ({ name }) => ({ name }),
);

/** `$1`.`$2` has no column besides those the JSON array `$3` names, or does not exist. Reads only the catalogues, like the checks of columns. */
const absentOrHasOnlyColumns = `SELECT NOT EXISTS (
  SELECT 1 FROM pg_catalog.pg_attribute a
  JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = $1 AND c.relname = $2 AND a.attnum > 0 AND NOT a.attisdropped
    AND a.attname::text NOT IN (SELECT jsonb_array_elements_text($3::jsonb))
) AS "result"`;

const releaseCandidateMarkerColumns = releaseCandidateMarker.columns.map(({ name }) => name);

/** What a step's meta says a schema may hold, so the runner can name every other object in it when the check fails. */
function schemaHoldsOnly(schema: string, allowed: readonly AllowedTable[]) {
  return {
    schemaHoldsOnly: {
      schema,
      tables: allowed.map((table) =>
        table.columns === undefined
          ? { name: table.name }
          : { name: table.name, columns: table.columns },
      ),
    },
  };
}

function expectedColumnsJson(allowed: readonly AllowedTable[]): string {
  return JSON.stringify(
    allowed.flatMap((table) =>
      table.columns === undefined
        ? [{ table: table.name }]
        : table.columns.map((column) => ({
            table: table.name,
            column: column.name,
            type: column.type,
            notNull: column.notNull,
          })),
    ),
  );
}

/**
 * The objects in schema `$1` other than the tables `$2` lists, each with exactly its columns, or in any form where `$2` gives it no column. It lists what depends on the schema, as the check that a schema is empty does, so it finds every kind of object. A sequence a table in the schema owns, such as the one behind a `bigserial` column, belongs to that table and is not listed, nor are indexes and constraints. Reads only the catalogues, so the role's privileges hide nothing.
 */
const objectsNotExpected = `WITH "expected" AS (
  SELECT * FROM jsonb_to_recordset($2::jsonb) AS e("table" text, "column" text, "type" text, "notNull" boolean)
), "own" AS (
  SELECT c.oid FROM pg_catalog.pg_class c
  WHERE c.relnamespace = to_regnamespace($1) AND c.relkind = 'r'
    AND c.relname::text IN (SELECT "table" FROM "expected")
    AND (EXISTS (SELECT 1 FROM "expected" WHERE "table" = c.relname::text AND "column" IS NULL) OR NOT EXISTS (
      (SELECT a.attname::text, format_type(a.atttypid, a.atttypmod), a.attnotnull
       FROM pg_catalog.pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
       EXCEPT
       SELECT "column", "type", "notNull" FROM "expected" WHERE "table" = c.relname::text)
      UNION ALL
      (SELECT "column", "type", "notNull" FROM "expected" WHERE "table" = c.relname::text
       EXCEPT
       SELECT a.attname::text, format_type(a.atttypid, a.atttypmod), a.attnotnull
       FROM pg_catalog.pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped)
    ))
), "owned sequence" AS (
  SELECT d.objid AS oid FROM pg_catalog.pg_depend d JOIN pg_catalog.pg_class t ON d.refobjid = t.oid
  WHERE d.classid = 'pg_catalog.pg_class'::regclass AND d.refclassid = 'pg_catalog.pg_class'::regclass
    AND d.deptype IN ('a', 'i') AND t.relnamespace = to_regnamespace($1)
)
SELECT 1
FROM pg_catalog.pg_depend d
WHERE d.refclassid = 'pg_catalog.pg_namespace'::regclass AND d.refobjid = to_regnamespace($1) AND d.deptype = 'n'
  AND NOT (d.classid = 'pg_catalog.pg_class'::regclass
    AND d.objid IN (SELECT oid FROM "own" UNION ALL SELECT oid FROM "owned sequence"))`;

/**
 * Whether schema `$1` holds Prisma's `signatures` table with the columns every release of this major reads. A later release of this major may add columns and tables to schema `prisma`, and this migration runs again when a command cannot see the Prisma contract space's row, so it takes such a schema as Prisma's in any later form and leaves each table's form to the checks of its columns.
 */
const holdsPrismaSignatures = `EXISTS (
  SELECT 1 FROM pg_catalog.pg_class c
  WHERE c.relnamespace = to_regnamespace($1) AND c.relname = 'signatures' AND c.relkind = 'r'
    AND (
      SELECT count(*) FROM pg_catalog.pg_attribute a
      WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
        AND (a.attname::text, format_type(a.atttypid, a.atttypmod)) IN (
          ('space', 'text'), ('core_hash', 'text'), ('profile_hash', 'text'), ('invariants', 'text[]')
        )
    ) = 4
)`;

/** Creating a table in a schema needs the USAGE and CREATE privileges on it, which the schema's owner, a superuser or a role granted them has. A schema that holds anything passes, since the check before this one found only Prisma's own tables in it, and so does any `prisma` while the release candidates' schema exists, whose rename checks what it needs itself. */
const absentNotEmptyOrMayCreateIn = `SELECT to_regnamespace($2) IS NOT NULL OR NOT EXISTS (
  SELECT 1 FROM pg_namespace n
  WHERE n.nspname = $1
    AND NOT (has_schema_privilege(n.oid, 'USAGE') AND has_schema_privilege(n.oid, 'CREATE'))
    AND NOT EXISTS (
      SELECT 1 FROM pg_depend
      WHERE refclassid = 'pg_namespace'::regclass AND refobjid = n.oid AND deptype = 'n'
    )
) AS "result"`;

const ownerPrivilegesReason: Record<ReleaseCandidateTableName, string> = {
  marker: `this migration drops it once its rows are moved into ${qualified('signatures')} and ${qualified('config')}, and dropping a table needs those privileges`,
  ledger:
    "a later migration of Prisma's own tables may add a column to it, and that needs those privileges",
  contract:
    "a later migration of Prisma's own tables may add a column to it, and that needs those privileges",
};

const giveToMigratingRole = `Give the schema and its tables to the migrating role with ALTER SCHEMA "${RELEASE_CANDIDATE_SCHEMA}" OWNER TO <migrating role>, then ${releaseCandidateTables
  .map(
    (table) =>
      `ALTER TABLE ${qualified(table.name, RELEASE_CANDIDATE_SCHEMA)} OWNER TO <migrating role>`,
  )
  .join(', ')}.`;

function nullability(column: ExpectedColumn): string {
  return column.notNull ? 'NOT NULL' : 'nullable';
}

function checkColumns(
  table: TableForm<TableName | ReleaseCandidateTableName>,
  schema: string,
  id: string,
  origin: string,
  otherForm: string,
) {
  return rawSql({
    id,
    label: `Check the columns of table ${qualified(table.name, schema)}`,
    operationClass: 'additive',
    target: { id: 'postgres', details: { schema, objectType: 'table', name: table.name } },
    precheck: table.columns.map((column) => ({
      description: `Table ${qualified(table.name, schema)}${origin} must have column "${column.name}" of type ${column.type}, ${nullability(column)}. ${otherForm}`,
      sql: absentOrColumnHasForm,
      params: [schema, table.name, column.name, column.type, column.notNull],
    })),
    execute: [],
    postcheck: [],
  });
}

function rowSecurityHidesNoMarkerRow(schema: string, whatTheRoleCanDo: string) {
  return {
    description: `Row-level security must not hide any row of table ${qualified('marker', schema)} from the role that runs this command, because this migration copies its rows into ${qualified('signatures')} and ${qualified('config')} and then drops it, so a row it cannot read would be lost. ${whatTheRoleCanDo}`,
    sql: absentOrRowSecurityHidesNoRow,
    params: [schema, 'marker'],
  };
}

function raiseUnlessRowSecurityHidesNoMarkerRow(check: { readonly description: string }): string {
  return `DO $$
BEGIN
  IF NOT (${rowSecurityHidesNoRow(`'${SCHEMA}'`, "'marker'")}) THEN
    RAISE EXCEPTION '%', '${check.description.replaceAll("'", "''")}';
  END IF;
END
$$`;
}

const turnOffForcedRowSecurity = (schema: string) =>
  `ALTER TABLE ${qualified('marker', schema)} NO FORCE ROW LEVEL SECURITY`;

const moveMarkerRowSecurityCheck = rowSecurityHidesNoMarkerRow(
  SCHEMA,
  `A role that owns the table can turn off forced row-level security on it with ${turnOffForcedRowSecurity(SCHEMA)}, then run the command. A role that does not own the table can do neither that nor the drop, so run the command as the table's owner, or as a role that bypasses row-level security and also owns the table.`,
);

export default class M extends Migration {
  override describe() {
    return {
      from: null,
      to: 'a09d73074364119375be59dce815cc2d47ce9c1789ea2fd977d20c6f51735307',
    };
  }

  override get operations() {
    return [
      ...releaseCandidateTables.map((table) =>
        checkColumns(
          table,
          RELEASE_CANDIDATE_SCHEMA,
          `_prisma.check-release-candidate-columns.${table.name}`,
          ', which the release candidates of Prisma 8 created,',
          'Prisma brings up to date only the tables the release candidates of Prisma 8 created, and leaves a table in another form, such as one from before the release candidates, as it is.',
        ),
      ),
      rawSql({
        id: '_prisma.check-schema-holds-only-prisma-tables',
        label: `Check that schema "${SCHEMA}" holds only Prisma's own tables`,
        operationClass: 'additive',
        target: { id: 'postgres' },
        precheck: [
          {
            description: `Schema "${SCHEMA}" must hold nothing but Prisma's own tables, because this release keeps its own tables in "${SCHEMA}" and never mixes them with a project's own objects. A schema "${SCHEMA}" that holds anything else, and has no table "signatures" of Prisma's, is the project's own. ${projectSchemaRename} This command found objects there that Prisma did not create.`,
            sql: `SELECT ${holdsPrismaSignatures} OR NOT EXISTS (${objectsNotExpected}) AS "result"`,
            params: [SCHEMA, expectedColumnsJson(tablesPrismaKeepsInItsSchema)],
            meta: schemaHoldsOnly(SCHEMA, tablesPrismaKeepsInItsSchema),
          },
          {
            description: `The role that runs this command must have the USAGE and CREATE privileges on schema "${SCHEMA}" while the schema is empty, because Prisma creates its own tables in an empty "${SCHEMA}". Grant them with GRANT USAGE, CREATE ON SCHEMA "${SCHEMA}" TO <migrating role>, or drop the schema with DROP SCHEMA "${SCHEMA}", then run the command again.`,
            sql: absentNotEmptyOrMayCreateIn,
            params: [SCHEMA, RELEASE_CANDIDATE_SCHEMA],
          },
        ],
        execute: [],
        postcheck: [],
      }),
      rawSql({
        id: '_prisma.rename-release-candidate-schema',
        label: `Rename schema "${RELEASE_CANDIDATE_SCHEMA}" to "${SCHEMA}"`,
        operationClass: 'widening',
        target: { id: 'postgres' },
        precheck: [
          {
            description: `Schema "${SCHEMA}" must be empty while schema "${RELEASE_CANDIDATE_SCHEMA}" exists. This release keeps Prisma's own tables in "${SCHEMA}", and "${RELEASE_CANDIDATE_SCHEMA}" holds the tables a release candidate of Prisma 8 created, so Prisma drops an empty "${SCHEMA}" and renames "${RELEASE_CANDIDATE_SCHEMA}" to it, and does not choose between them when "${SCHEMA}" holds anything. Follow the upgrade instructions before dropping either schema.`,
            sql: schemaAbsentOrEmpty,
            params: [SCHEMA],
          },
          {
            description: `Schema "${RELEASE_CANDIDATE_SCHEMA}" must hold nothing but the tables "marker", "ledger" and "contract" that the release candidates of Prisma 8 created there, with their sequences, indexes and constraints, because Prisma renames it to "${SCHEMA}", which holds only Prisma's own tables. Those three tables hold Prisma's records, so do not drop them; "ledger" and "contract" are kept whatever columns a project added to them, and Prisma moves the rows of "marker" and drops it. Move each other object to a schema of the project's own, for a view with ALTER VIEW "${RELEASE_CANDIDATE_SCHEMA}".<view> SET SCHEMA <other schema>, or drop it, then run the command again. This command found objects there that Prisma did not create.`,
            sql: `SELECT NOT EXISTS (${objectsNotExpected}) AS "result"`,
            params: [
              RELEASE_CANDIDATE_SCHEMA,
              expectedColumnsJson(releaseCandidateTablesInAnyForm),
            ],
            meta: schemaHoldsOnly(RELEASE_CANDIDATE_SCHEMA, releaseCandidateTablesInAnyForm),
          },
          {
            description: `Table ${qualified('marker', RELEASE_CANDIDATE_SCHEMA)}, which the release candidates of Prisma 8 created, must have no columns but theirs, ${releaseCandidateMarkerColumns.map((name) => `"${name}"`).join(', ')}, because Prisma copies its rows into ${qualified('signatures')} and ${qualified('config')}, which keep only some of those columns, and then drops it, so the data in any other column would be lost. Copy the data of each other column to a table of the project's own, for example with CREATE TABLE <table> AS SELECT "space", <column> FROM ${qualified('marker', RELEASE_CANDIDATE_SCHEMA)}, drop the column with ALTER TABLE ${qualified('marker', RELEASE_CANDIDATE_SCHEMA)} DROP COLUMN <column>, then run the command again. This command found such columns there.`,
            sql: absentOrHasOnlyColumns,
            params: [
              RELEASE_CANDIDATE_SCHEMA,
              'marker',
              JSON.stringify(releaseCandidateMarkerColumns),
            ],
            meta: {
              tableHoldsOnlyColumns: {
                schema: RELEASE_CANDIDATE_SCHEMA,
                table: 'marker',
                columns: releaseCandidateMarkerColumns,
              },
            },
          },
          {
            description: `The role that runs this command must have the privileges of the role that owns schema "${SCHEMA}", because Prisma drops the empty "${SCHEMA}" before it renames schema "${RELEASE_CANDIDATE_SCHEMA}" to "${SCHEMA}", and dropping a schema needs them. Give the empty schema to the migrating role with ALTER SCHEMA "${SCHEMA}" OWNER TO <migrating role>, or drop it with DROP SCHEMA "${SCHEMA}".`,
            sql: absentOrHasSchemaOwnerPrivileges,
            params: [SCHEMA],
          },
          {
            description: `The role that runs this command must have the privileges of the role that owns schema "${RELEASE_CANDIDATE_SCHEMA}", because renaming a schema needs them. Find the owners of the schema and its tables with SELECT nspowner::regrole FROM pg_namespace WHERE nspname = '${RELEASE_CANDIDATE_SCHEMA}' and SELECT relname, relowner::regrole FROM pg_class WHERE relnamespace = to_regnamespace('${RELEASE_CANDIDATE_SCHEMA}') AND relkind = 'r'. ${giveToMigratingRole}`,
            sql: absentOrHasSchemaOwnerPrivileges,
            params: [RELEASE_CANDIDATE_SCHEMA],
          },
          ...releaseCandidateTables.map((table) => ({
            description: `The role that runs this command must have the privileges of the role that owns table ${qualified(table.name, RELEASE_CANDIDATE_SCHEMA)}, because ${ownerPrivilegesReason[table.name]}. ${giveToMigratingRole}`,
            sql: absentOrHasTableOwnerPrivileges,
            params: [RELEASE_CANDIDATE_SCHEMA, table.name],
          })),
          {
            description: `No object outside table ${qualified('marker', RELEASE_CANDIDATE_SCHEMA)} may depend on it, because this migration drops it once its rows are moved into ${qualified('signatures')} and ${qualified('config')}, and PostgreSQL does not drop a table another object depends on. Drop each such object, such as a view over the table, then create them again over ${qualified('signatures')} once the command has run.`,
            sql: absentOrNothingDependsOnTable,
            params: [RELEASE_CANDIDATE_SCHEMA, 'marker'],
            meta: { tableDependents: { schema: RELEASE_CANDIDATE_SCHEMA, table: 'marker' } },
          },
          rowSecurityHidesNoMarkerRow(
            RELEASE_CANDIDATE_SCHEMA,
            `The role owns the table, as the checks before this one require, so it can turn off forced row-level security on it with ${turnOffForcedRowSecurity(RELEASE_CANDIDATE_SCHEMA)}. Or run the command once as a role that bypasses row-level security and also owns the schema and its tables.`,
          ),
          {
            description: `The role that runs this command must have the CREATE privilege on the database, because renaming schema "${RELEASE_CANDIDATE_SCHEMA}" needs it. Grant it with GRANT CREATE ON DATABASE <database> TO <migrating role>, or run the command once as a role that has it and also owns the schema and its tables.`,
            sql: mayCreateInDatabase,
            params: [],
          },
        ],
        execute: [
          {
            description: `drop schema "${SCHEMA}" if it exists, which the database refuses when anything is in it`,
            sql: `DROP SCHEMA IF EXISTS "${SCHEMA}"`,
          },
          {
            description: `rename schema "${RELEASE_CANDIDATE_SCHEMA}" to "${SCHEMA}"`,
            sql: `ALTER SCHEMA "${RELEASE_CANDIDATE_SCHEMA}" RENAME TO "${SCHEMA}"`,
          },
        ],
        postcheck: [
          {
            description: `Schema "${RELEASE_CANDIDATE_SCHEMA}" must no longer exist once it is renamed to "${SCHEMA}".`,
            sql: schemaAbsent,
            params: [RELEASE_CANDIDATE_SCHEMA],
          },
        ],
      }),
      rawSql({
        id: '_prisma.create-schema',
        label: `Create schema "${SCHEMA}"`,
        operationClass: 'additive',
        target: { id: 'postgres' },
        precheck: [],
        execute: [
          {
            description: `create schema "${SCHEMA}"`,
            sql: `CREATE SCHEMA IF NOT EXISTS "${SCHEMA}"`,
          },
        ],
        postcheck: [
          {
            description: `Schema "${SCHEMA}" must exist.`,
            sql: schemaExists,
            params: [SCHEMA],
          },
        ],
      }),
      ...tables.map((table) =>
        rawSql({
          id: `_prisma.create-table.${table.name}`,
          label: `Create table ${qualified(table.name)}`,
          operationClass: 'additive',
          target: {
            id: 'postgres',
            details: { schema: SCHEMA, objectType: 'table', name: table.name },
          },
          precheck: [],
          execute: [{ description: `create table ${qualified(table.name)}`, sql: table.create }],
          postcheck: [
            {
              description: `Table ${qualified(table.name)} must exist.`,
              sql: tableExists,
              params: [qualified(table.name)],
            },
          ],
        }),
      ),
      checkColumns(
        releaseCandidateMarker,
        SCHEMA,
        '_prisma.check-columns.marker',
        '',
        'Prisma moves the rows of this table only in the form the release candidates of Prisma 8 created it in, and leaves a table in another form as it is.',
      ),
      ...tables.map((table) =>
        checkColumns(
          table,
          SCHEMA,
          `_prisma.check-columns.${table.name}`,
          '',
          'This release of Prisma reads and writes this table only in the form it creates.',
        ),
      ),
      rawSql({
        id: '_prisma.move-marker',
        label: `Move table ${qualified('marker')} into ${qualified('signatures')} and ${qualified('config')}`,
        operationClass: 'data',
        target: {
          id: 'postgres',
          details: { schema: SCHEMA, objectType: 'table', name: 'marker' },
        },
        precheck: [moveMarkerRowSecurityCheck],
        execute: [
          {
            description: `lock table ${qualified('marker')} in SHARE mode until the command commits, so that neither its row-level security nor its rows can change before it is dropped`,
            sql: `LOCK TABLE ${qualified('marker')} IN SHARE MODE`,
          },
          {
            description: `check again, under the lock, that row-level security hides no row of ${qualified('marker')}, since its owner may have turned it on after the check before this step`,
            sql: raiseUnlessRowSecurityHidesNoMarkerRow(moveMarkerRowSecurityCheck),
          },
          {
            description: `copy each row of ${qualified('marker')} into ${qualified('signatures')}, with its hashes, its invariants and when it was written`,
            sql: `INSERT INTO ${qualified('signatures')} ("space", "core_hash", "profile_hash", "invariants", "signed_at")
SELECT "space", "core_hash", "profile_hash", "invariants", "updated_at" FROM ${qualified('marker')}`,
          },
          {
            description: `copy the policies recorded on the application's row of ${qualified('marker')}, when it records them, into ${qualified('config')}`,
            sql: `INSERT INTO ${qualified('config')} ("policies")
SELECT "meta" -> 'policies' FROM ${qualified('marker')}
WHERE "space" = '${APPLICATION_SPACE}' AND "meta" -> 'policies' IS NOT NULL`,
          },
          {
            description: `drop table ${qualified('marker')}`,
            sql: `DROP TABLE ${qualified('marker')}`,
          },
        ],
        postcheck: [
          {
            description: `Table ${qualified('marker')} must no longer exist once its rows are moved into ${qualified('signatures')} and ${qualified('config')}.`,
            sql: tableAbsent,
            params: [qualified('marker')],
          },
        ],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
