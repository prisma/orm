#!/usr/bin/env -S node
/**
 * The first migration of the `_prisma` contract space: Prisma's own tables `prisma_signatures`, `prisma_config` and `prisma_ledger`. MariaDB applies it too, since its target is built from MySQL's.
 *
 * Written by hand, because the planner cannot produce column checks or moving rows. Every step is skipped when its result already holds, so it also brings up to date a database a release candidate set up: it moves the rows of the release candidates' `_prisma_marker` into `prisma_signatures` and `prisma_config`, and those of `_prisma_ledger` into `prisma_ledger`, and drops both. Each table's columns are checked before anything changes, so a database whose tables are in another form, or whose table of one of these names is the project's own, stops here unchanged.
 *
 * MySQL commits each DDL statement as it runs, so a run that stops part way leaves what it did. Running it again finishes: each table is created only when absent, each copy skips the rows an earlier run copied, and each old table is dropped only after its rows are copied. `_prisma_marker` is moved and dropped last, after the ledger, so that while any part of the move is unfinished a release candidate's table is still there, which every read outside the `_prisma` space takes to mean the tables are behind.
 *
 * Its names are written out here, not taken from the target's shared constants, so a later change to those cannot change this migration.
 *
 * Re-emit `ops.json` and `migration.json` after editing, from `packages/3-targets/mysql/1-mysql/2-adapter`: `pnpm exec tsx ../1-target/migrations/20261201T1800_create_prisma_tables/migration.ts --config prisma-tables.config.ts`.
 */
import { APP_UPGRADE_GUIDES_URL } from '@internal/utils/upgrade-guides';
import { Migration, MigrationCLI, rawSql } from '../../src/exports/migration';

const APPLICATION_SPACE = 'app';

/** The check constraint that keeps `prisma_config` to its one row. */
const CONFIG_CHECK = 'prisma_config_single_row';

type TableName = 'prisma_signatures' | 'prisma_config' | 'prisma_ledger';
type ReleaseCandidateTableName = '_prisma_marker' | '_prisma_ledger';

interface ExpectedColumn {
  readonly name: string;
  /** The `DATA_TYPE` `information_schema` reports. MariaDB reports a `json` column as `longtext`. */
  readonly types: readonly string[];
  readonly notNull: boolean;
}

interface TableForm<Name extends string> {
  readonly name: Name;
  readonly columns: readonly ExpectedColumn[];
}

const column = (name: string, type: string, notNull: boolean): ExpectedColumn => ({
  name,
  types: [type],
  notNull,
});

/** What the release candidates of Prisma 8 created, the same in each from `8.0.0-rc.20`, the first to support MySQL. These checks do not read defaults. */
const releaseCandidateTables: readonly (TableForm<ReleaseCandidateTableName> & {
  readonly key: string;
})[] = [
  {
    name: '_prisma_marker',
    key: 'space',
    columns: [
      column('space', 'varchar', true),
      column('core_hash', 'varchar', true),
      column('profile_hash', 'varchar', true),
      column('contract_json', 'longtext', false),
      column('canonical_version', 'int', false),
      column('updated_at', 'datetime', true),
      column('app_tag', 'text', false),
      column('meta', 'text', true),
      column('invariants', 'text', true),
    ],
  },
  {
    name: '_prisma_ledger',
    key: 'id',
    columns: [
      column('id', 'bigint', true),
      column('created_at', 'datetime', true),
      column('space', 'varchar', true),
      column('migration_name', 'text', true),
      column('migration_hash', 'varchar', true),
      column('origin_core_hash', 'varchar', false),
      column('origin_profile_hash', 'varchar', false),
      column('destination_core_hash', 'varchar', true),
      column('destination_profile_hash', 'varchar', false),
      column('contract_json_before', 'longtext', false),
      column('contract_json_after', 'longtext', false),
      column('operations', 'longtext', true),
    ],
  },
];

const tables: ReadonlyArray<TableForm<TableName> & { readonly create: string }> = [
  {
    name: 'prisma_signatures',
    create: `CREATE TABLE IF NOT EXISTS \`prisma_signatures\` (
  \`space\` varchar(191) NOT NULL,
  \`core_hash\` varchar(191) NOT NULL,
  \`profile_hash\` varchar(191) NOT NULL,
  \`invariants\` text NOT NULL DEFAULT ('[]'),
  \`signed_at\` datetime(3) NOT NULL DEFAULT (CURRENT_TIMESTAMP(3)),
  PRIMARY KEY (\`space\`)
)`,
    columns: [
      column('space', 'varchar', true),
      column('core_hash', 'varchar', true),
      column('profile_hash', 'varchar', true),
      column('invariants', 'text', true),
      column('signed_at', 'datetime', true),
    ],
  },
  {
    name: 'prisma_config',
    create: `CREATE TABLE IF NOT EXISTS \`prisma_config\` (
  \`id\` int NOT NULL DEFAULT 1,
  \`policies\` text NOT NULL DEFAULT ('{}'),
  PRIMARY KEY (\`id\`),
  CONSTRAINT \`${CONFIG_CHECK}\` CHECK (\`id\` = 1)
)`,
    columns: [column('id', 'int', true), column('policies', 'text', true)],
  },
  {
    name: 'prisma_ledger',
    create: `CREATE TABLE IF NOT EXISTS \`prisma_ledger\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`created_at\` datetime(3) NOT NULL DEFAULT (CURRENT_TIMESTAMP(3)),
  \`space\` varchar(191) NOT NULL,
  \`migration_name\` text NOT NULL,
  \`migration_hash\` varchar(191) NOT NULL,
  \`origin_core_hash\` varchar(191),
  \`origin_profile_hash\` varchar(191),
  \`destination_core_hash\` varchar(191) NOT NULL,
  \`destination_profile_hash\` varchar(191),
  \`operations\` json NOT NULL,
  PRIMARY KEY (\`id\`)
)`,
    columns: [
      column('id', 'bigint', true),
      column('created_at', 'datetime', true),
      column('space', 'varchar', true),
      column('migration_name', 'text', true),
      column('migration_hash', 'varchar', true),
      column('origin_core_hash', 'varchar', false),
      column('origin_profile_hash', 'varchar', false),
      column('destination_core_hash', 'varchar', true),
      column('destination_profile_hash', 'varchar', false),
      { name: 'operations', types: ['json', 'longtext'], notNull: true },
    ],
  },
];

const inDatabase = 'TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?';
/** A base table of the name, compared as the server compares table names. */
const isBaseTable = `EXISTS (SELECT 1 FROM information_schema.TABLES WHERE ${inDatabase} AND TABLE_TYPE = 'BASE TABLE')`;
const tableExists = `SELECT ${isBaseTable} AS result`;
const tableAbsent = `SELECT NOT ${isBaseTable} AS result`;

/** Whether the ledger rows `a` and `b` are the same entry: the same space, migration and contracts, written at the same time. */
const sameLedgerEntry = (a: string, b: string): string =>
  ['space', 'migration_hash', 'created_at', 'destination_core_hash']
    .map((column) => `${a}.\`${column}\` = ${b}.\`${column}\``)
    .concat(`${a}.\`origin_core_hash\` <=> ${b}.\`origin_core_hash\``)
    .join(' AND ');

/** The copy in `prisma_ledger` of the release candidates' ledger row `l`, which an earlier run may have made under another id. */
const ledgerCopyOf = (l: string): string =>
  `SELECT 1 FROM \`prisma_ledger\` n WHERE ${sameLedgerEntry('n', l)}`;

/** The policies on the application's row `m` of `_prisma_marker`, or its `meta` as it is when that is not JSON. */
const MARKER_POLICIES =
  "CASE WHEN JSON_VALID(m.`meta`) THEN JSON_EXTRACT(m.`meta`, '$.policies') ELSE m.`meta` END";

const projectTableRename = (table: string): string =>
  `This check runs before the first migration changes anything, so the database is unchanged. If no model maps to the table, rename it with RENAME TABLE \`${table}\` TO <other name>, change the code that names it, then run the command again. If a model maps to it, do not rename it by hand, unless the database records no contract signature for the contract space whose model maps to it: rename it through a migration planned and applied with the Prisma release the project used before, as the upgrade instructions at ${APP_UPGRADE_GUIDES_URL} say, then upgrade and run the command again.`;

function quoted(values: readonly string[]): string {
  return values.map((value) => `'${value}'`).join(', ');
}

/** Column names are compared without regard to letter case, as MySQL compares them. */
function absentOrColumnHasForm(table: string, expected: ExpectedColumn) {
  return {
    sql: `SELECT NOT ${isBaseTable} OR EXISTS (
  SELECT 1 FROM information_schema.COLUMNS
  WHERE ${inDatabase} AND LOWER(COLUMN_NAME) = ? AND DATA_TYPE IN (${quoted(expected.types)}) AND IS_NULLABLE = ?
) AS result`,
    params: [table, table, expected.name, expected.notNull ? 'NO' : 'YES'],
  };
}

/** `information_schema.COLUMNS` lists generated and invisible columns too, whose values a drop would lose. A table that does not exist has no column, so it passes. */
function hasOnlyColumns(table: TableForm<string>): string {
  return `NOT EXISTS (
  SELECT 1 FROM information_schema.COLUMNS
  WHERE ${inDatabase} AND LOWER(COLUMN_NAME) NOT IN (${quoted(columnNames(table))})
)`;
}

/** Whether `key` is the table's primary key, alone. A table that does not exist passes. */
function absentOrKeyedBy(table: string, key: string) {
  const primaryKey = `FROM information_schema.KEY_COLUMN_USAGE WHERE ${inDatabase} AND CONSTRAINT_NAME = 'PRIMARY'`;
  return {
    sql: `SELECT NOT ${isBaseTable} OR (
  (SELECT COUNT(*) ${primaryKey}) = 1
  AND EXISTS (SELECT 1 ${primaryKey} AND LOWER(COLUMN_NAME) = '${key}')
) AS result`,
    params: [table, table, table],
  };
}

/** A regular expression that finds the table's name in an object's SQL, in lower case, where it stands alone, between characters that cannot be part of a name, so a project's `my_prisma_marker_view` does not count. */
function standaloneName(table: string): string {
  return `(^|[^a-z0-9_$])${table}([^a-z0-9_$]|$)`;
}

/**
 * Nothing that dropping the table would break, drop with it or lose: a view of this database or of another that names the table, a trigger, routine or scheduled event of this database that names it, a trigger or check constraint on it, or a foreign key of a table in this database or another that references it. Views of other databases the role cannot see, objects whose definition the role cannot read, such as another account's routines, and triggers, routines and events of other databases, are not checked: they cannot be read, and only Prisma's own tables, which this migration drops by design, are at stake. A table that does not exist passes.
 */
function absentOrNothingDependsOn(table: string) {
  const pattern = standaloneName(table);
  return {
    sql: `SELECT NOT ${isBaseTable} OR (
  NOT EXISTS (
    SELECT 1 FROM information_schema.VIEWS
    WHERE (TABLE_SCHEMA = DATABASE() AND LOWER(VIEW_DEFINITION) REGEXP ?)
      OR (TABLE_SCHEMA <> DATABASE() AND LOCATE(CONCAT('\`', LOWER(DATABASE()), '\`.\`', ?, '\`'), LOWER(VIEW_DEFINITION)) > 0)
  )
  AND NOT EXISTS (SELECT 1 FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE() AND (EVENT_OBJECT_TABLE = ? OR LOWER(ACTION_STATEMENT) REGEXP ?))
  AND NOT EXISTS (SELECT 1 FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = DATABASE() AND LOWER(ROUTINE_DEFINITION) REGEXP ?)
  AND NOT EXISTS (SELECT 1 FROM information_schema.EVENTS WHERE EVENT_SCHEMA = DATABASE() AND LOWER(EVENT_DEFINITION) REGEXP ?)
  AND NOT EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = ? AND CONSTRAINT_TYPE = 'CHECK')
  AND NOT EXISTS (
    SELECT 1 FROM information_schema.KEY_COLUMN_USAGE
    WHERE REFERENCED_TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME = ?
      AND NOT (TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?)
  )
) AS result`,
    params: [table, pattern, table, table, pattern, pattern, pattern, table, table, table],
  };
}

/**
 * Whether `prisma_signatures` has the columns every release of this major reads the `_prisma` space's row through. A later release of this major may add columns to it, and this migration runs again when a command cannot see the space's row, so it takes `prisma_signatures` as Prisma's in any later form by those columns. It vouches for that table alone: MySQL commits each statement of this migration as it runs, so a run that stopped once it created `prisma_signatures` would otherwise take a project's own `prisma_config` or `prisma_ledger` as Prisma's.
 */
const holdsPrismaSignatures = `(
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'prisma_signatures'
    AND (LOWER(COLUMN_NAME), DATA_TYPE) IN (('space', 'varchar'), ('core_hash', 'varchar'), ('profile_hash', 'varchar'), ('invariants', 'text'))
) = 4`;

function nullability(expected: ExpectedColumn): string {
  return expected.notNull ? 'NOT NULL' : 'nullable';
}

function columnNames(table: TableForm<string>): readonly string[] {
  return table.columns.map(({ name }) => name);
}

function listedColumns(table: TableForm<string>): string {
  return table.columns.map(({ name }) => `\`${name}\``).join(', ');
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
    target: { id: 'mysql', details: { objectType: 'table', name: table.name } },
    precheck: table.columns.map((expected) => ({
      description: `Table "${table.name}"${origin} must have column "${expected.name}" of type ${expected.types.join(' or ')}, ${nullability(expected)}. ${otherForm}`,
      ...absentOrColumnHasForm(table.name, expected),
    })),
    execute: [],
    postcheck: [],
  });
}

export default class M extends Migration {
  override describe() {
    return {
      from: null,
      to: 'c9b8c35275d7654636b2ed1c50a9bcf3a5dc6f60893c73d43aa0e9aecb716eb1',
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
        target: { id: 'mysql' },
        precheck: releaseCandidateTables.flatMap((table) => [
          {
            description: `Table "${table.name}", which the release candidates of Prisma 8 created, must have column "${table.key}" as its primary key, and no other key column, because Prisma copies its rows into its own tables keyed by that column. Prisma brings up to date only the tables the release candidates of Prisma 8 created, and leaves a table in another form as it is.`,
            ...absentOrKeyedBy(table.name, table.key),
          },
          {
            description: `Table "${table.name}", which the release candidates of Prisma 8 created, must have no columns but theirs, ${listedColumns(table)}, because Prisma copies its rows into its own tables, which keep only some of those columns, and then drops it, so the data in any other column would be lost. Copy the data of each other column to a table of the project's own, drop the column with ALTER TABLE \`${table.name}\` DROP COLUMN <column>, then run the command again.`,
            sql: `SELECT ${hasOnlyColumns(table)} AS result`,
            params: [table.name],
            meta: { tableHoldsOnlyColumns: { table: table.name, columns: columnNames(table) } },
          },
          {
            description: `No view, trigger, routine or scheduled event may name table "${table.name}", which the release candidates of Prisma 8 created, no trigger or check constraint may be on it, and no foreign key may reference it, because Prisma drops it once its rows are moved into its own tables, and MySQL would drop a trigger or check constraint on it with it, leave a view, routine or event that names it pointing at nothing, and refuse to drop a table a foreign key references. A view of another database counts when it names the table; a check constraint on it counts because it would be lost with it. Drop each such view, trigger, routine or event, then create it again over Prisma's own tables once the command has run; drop each such check constraint with ALTER TABLE \`${table.name}\` DROP CHECK <name>, and each such foreign key with ALTER TABLE <table> DROP FOREIGN KEY <name>.`,
            ...absentOrNothingDependsOn(table.name),
            meta: { tableDependents: { table: table.name } },
          },
        ]),
        execute: [],
        postcheck: [],
      }),
      rawSql({
        id: '_prisma.check-tables-are-prisma-tables',
        label: "Check that the tables of Prisma's names are Prisma's",
        operationClass: 'additive',
        target: { id: 'mysql' },
        precheck: [
          ...tables.flatMap((table) => [
            {
              description: `Table "${table.name}" must not be the name of a view or another object that is not a table, because Prisma keeps its own records in a table of this name, and MySQL gives tables and views names from one set. Rename the view with RENAME TABLE \`${table.name}\` TO <other name>, change every place that names it, then run the command again.`,
              sql: `SELECT NOT EXISTS (SELECT 1 FROM information_schema.TABLES WHERE ${inDatabase} AND TABLE_TYPE <> 'BASE TABLE') AS result`,
              params: [table.name],
              meta: { tableNameTaken: { table: table.name } },
            },
            {
              description: `Table "${table.name}" must have no columns but Prisma's, ${listedColumns(table)}, because Prisma keeps its own records in a table of this name and never mixes them with a project's own, so a table "${table.name}" with other columns is the project's own. ${projectTableRename(table.name)}`,
              sql:
                table.name === 'prisma_signatures'
                  ? `SELECT ${holdsPrismaSignatures} OR ${hasOnlyColumns(table)} AS result`
                  : `SELECT ${hasOnlyColumns(table)} AS result`,
              params: [table.name],
              meta: { tableHoldsOnlyColumns: { table: table.name, columns: columnNames(table) } },
            },
          ]),
          {
            description: `Table "prisma_config", when it exists, must have column "id" as its primary key, and no other key column, and the check constraint "${CONFIG_CHECK}", because Prisma keeps the database's policies in its one row, id 1, and writes that row by its key, so a table "prisma_config" without them is the project's own, unless a release of Prisma created it. ${projectTableRename('prisma_config')}`,
            sql: `SELECT NOT ${isBaseTable} OR (
  (SELECT COUNT(*) FROM information_schema.KEY_COLUMN_USAGE WHERE ${inDatabase} AND CONSTRAINT_NAME = 'PRIMARY') = 1
  AND EXISTS (SELECT 1 FROM information_schema.KEY_COLUMN_USAGE WHERE ${inDatabase} AND CONSTRAINT_NAME = 'PRIMARY' AND LOWER(COLUMN_NAME) = 'id')
  AND EXISTS (SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = ? AND CONSTRAINT_TYPE = 'CHECK' AND CONSTRAINT_NAME = ?)
) AS result`,
            params: [
              'prisma_config',
              'prisma_config',
              'prisma_config',
              'prisma_config',
              CONFIG_CHECK,
            ],
          },
          {
            description: `No table but "prisma_config" may have a check constraint named "${CONFIG_CHECK}", because Prisma gives "prisma_config" a check constraint of this name, and MySQL keeps check constraint names for the whole database, so creating the table would fail there; the name is refused on MariaDB too, which keeps them per table. Drop the constraint with ALTER TABLE <table> DROP CHECK ${CONFIG_CHECK}, add it again under another name, then run the command again.`,
            sql: `SELECT NOT EXISTS (
  SELECT 1 FROM information_schema.TABLE_CONSTRAINTS
  WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_TYPE = 'CHECK' AND CONSTRAINT_NAME = ? AND TABLE_NAME <> 'prisma_config'
) AS result`,
            params: [CONFIG_CHECK],
            meta: { constraintNameTaken: { constraint: CONFIG_CHECK, table: 'prisma_config' } },
          },
        ],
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
          target: { id: 'mysql', details: { objectType: 'table', name: table.name } },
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
        id: '_prisma.move-ledger',
        label: 'Move table "_prisma_ledger" into "prisma_ledger"',
        operationClass: 'data',
        target: { id: 'mysql', details: { objectType: 'table', name: '_prisma_ledger' } },
        precheck: [],
        execute: [
          {
            description:
              'copy each row of "_prisma_ledger" that an earlier run did not copy into "prisma_ledger", with its id, in order, while every row of "prisma_ledger" is the copy of a row of "_prisma_ledger" with the same id; after a release candidate\'s tool created "_prisma_ledger" again, its ids start over and would sort its rows before the earlier ones',
            sql: `INSERT INTO \`prisma_ledger\` (\`id\`, \`created_at\`, \`space\`, \`migration_name\`, \`migration_hash\`, \`origin_core_hash\`, \`origin_profile_hash\`, \`destination_core_hash\`, \`destination_profile_hash\`, \`operations\`)
SELECT l.\`id\`, l.\`created_at\`, l.\`space\`, l.\`migration_name\`, l.\`migration_hash\`, l.\`origin_core_hash\`, l.\`origin_profile_hash\`, l.\`destination_core_hash\`, l.\`destination_profile_hash\`, l.\`operations\`
FROM \`_prisma_ledger\` l
WHERE NOT EXISTS (${ledgerCopyOf('l')})
  AND NOT EXISTS (SELECT 1 FROM \`prisma_ledger\` n WHERE NOT EXISTS (SELECT 1 FROM \`_prisma_ledger\` c WHERE c.\`id\` = n.\`id\` AND ${sameLedgerEntry('n', 'c')}))
ORDER BY l.\`id\``,
          },
          {
            description:
              'copy each row of "_prisma_ledger" still not copied, in order, under a new id above every other',
            sql: `INSERT INTO \`prisma_ledger\` (\`created_at\`, \`space\`, \`migration_name\`, \`migration_hash\`, \`origin_core_hash\`, \`origin_profile_hash\`, \`destination_core_hash\`, \`destination_profile_hash\`, \`operations\`)
SELECT l.\`created_at\`, l.\`space\`, l.\`migration_name\`, l.\`migration_hash\`, l.\`origin_core_hash\`, l.\`origin_profile_hash\`, l.\`destination_core_hash\`, l.\`destination_profile_hash\`, l.\`operations\`
FROM \`_prisma_ledger\` l
WHERE NOT EXISTS (${ledgerCopyOf('l')})
ORDER BY l.\`id\``,
          },
          { description: 'drop table "_prisma_ledger"', sql: 'DROP TABLE `_prisma_ledger`' },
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
      rawSql({
        id: '_prisma.move-marker',
        label: 'Move table "_prisma_marker" into "prisma_signatures" and "prisma_config"',
        operationClass: 'data',
        target: { id: 'mysql', details: { objectType: 'table', name: '_prisma_marker' } },
        precheck: [],
        execute: [
          {
            description:
              'copy each row of "_prisma_marker" into "prisma_signatures", with its hashes, its invariants and when it was written, replacing the copy an earlier run made, which a release candidate\'s tool may have moved on since, except a row of the space "_prisma", whose row in "prisma_signatures" only the runner writes, once the move has finished',
            sql: `INSERT INTO \`prisma_signatures\` (\`space\`, \`core_hash\`, \`profile_hash\`, \`invariants\`, \`signed_at\`)
SELECT m.\`space\`, m.\`core_hash\`, m.\`profile_hash\`, m.\`invariants\`, m.\`updated_at\`
FROM \`_prisma_marker\` m
WHERE m.\`space\` <> '_prisma'
ON DUPLICATE KEY UPDATE \`core_hash\` = m.\`core_hash\`, \`profile_hash\` = m.\`profile_hash\`, \`invariants\` = m.\`invariants\`, \`signed_at\` = m.\`updated_at\``,
          },
          {
            description: `copy the policies recorded on the application's row of "_prisma_marker", when it records them, into "prisma_config", replacing the copy an earlier run made, which a release candidate's tool may have changed since; a "meta" that is not JSON is copied as it is, so the policies read as unreadable instead of as the defaults`,
            sql: `INSERT INTO \`prisma_config\` (\`id\`, \`policies\`)
SELECT 1, ${MARKER_POLICIES}
FROM \`_prisma_marker\` m
WHERE m.\`space\` = '${APPLICATION_SPACE}'
  AND CASE WHEN JSON_VALID(m.\`meta\`) THEN JSON_EXTRACT(m.\`meta\`, '$.policies') IS NOT NULL ELSE TRUE END
ON DUPLICATE KEY UPDATE \`policies\` = ${MARKER_POLICIES}`,
          },
          { description: 'drop table "_prisma_marker"', sql: 'DROP TABLE `_prisma_marker`' },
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
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
