import type { SqlControlDriverInstance } from '@internal/sql-contract/types';
import {
  type AnyQueryAst,
  type LoweredStatement,
  RawExpr,
} from '@internal/sql-relational-core/ast';
import { PG_TIMESTAMPTZ_STRING_CODEC_ID } from '@internal/target-postgres/codec-ids';
import {
  int8,
  jsonb,
  PRISMA_TABLE_NAMES,
  PRISMA_TABLES_SCHEMA,
  type PrismaTableName,
  pgTable,
  type RELEASE_CANDIDATE_MARKER_TABLE,
  text,
  textArray,
  timestamptz,
} from '@internal/target-postgres/contract-free';
import { encodeControlQueryParams } from './control-codecs';

/** One row per contract space: the hashes of the contract it was signed with, its invariants, and when it was signed. */
export const signatures = pgTable(
  { name: PRISMA_TABLE_NAMES.signatures, schema: PRISMA_TABLES_SCHEMA },
  {
    space: text(),
    core_hash: text(),
    profile_hash: text(),
    invariants: textArray(),
    signed_at: timestamptz(),
  },
);

/** The database's one row of settings: the policies, as the framework stores them. */
export const config = pgTable(
  { name: PRISMA_TABLE_NAMES.config, schema: PRISMA_TABLES_SCHEMA },
  { policies: jsonb() },
);

/**
 * The columns every release of Prisma 8 reads the Prisma contract space's own row through. A later release may add columns to `prisma.signatures` and change the rest of Prisma's own tables, but never these, so each release recognises the row whatever release brought the database further.
 */
export const PRISMA_CONTRACT_SPACE_SIGNATURE_COLUMNS = [
  signatures.space,
  signatures.core_hash,
  signatures.profile_hash,
  signatures.invariants,
] as const;

/**
 * Writeable subset of the `prisma.ledger` table. Omits the
 * DB-generated `id` (bigserial) and `created_at` (default `now()`) so the
 * insert path doesn't have to pass them.
 */
export const ledger = pgTable(
  { name: PRISMA_TABLE_NAMES.ledger, schema: PRISMA_TABLES_SCHEMA },
  {
    space: text(),
    migration_name: text(),
    migration_hash: text(),
    origin_core_hash: text({ nullable: true }),
    destination_core_hash: text(),
    operations: jsonb(),
  },
);

/**
 * Content-addressed contract store: one row per distinct contract, keyed
 * by its storage hash. The ledger's `origin_core_hash` /
 * `destination_core_hash` resolve here by hash equality, so both
 * endpoints of every edge are direct lookups and a contract revisited by
 * a rollback cycle is stored exactly once (upsert DO NOTHING).
 */
export const ledgerContract = pgTable(
  { name: PRISMA_TABLE_NAMES.contract, schema: PRISMA_TABLES_SCHEMA },
  {
    core_hash: text(),
    contract_json: jsonb(),
  },
);

/**
 * Read-side handle covering every column of `prisma.ledger`,
 * including the DB-generated `id` (for ORDER BY) and `created_at`.
 */
export const ledgerReadShape = pgTable(
  { name: PRISMA_TABLE_NAMES.ledger, schema: PRISMA_TABLES_SCHEMA },
  {
    id: int8(),
    space: text(),
    migration_name: text(),
    migration_hash: text(),
    origin_core_hash: text({ nullable: true }),
    origin_profile_hash: text({ nullable: true }),
    destination_core_hash: text(),
    destination_profile_hash: text({ nullable: true }),
    operations: jsonb(),
    created_at: timestamptz(),
  },
);

export const NOW = new RawExpr({
  parts: ['now()'],
  returns: { codecId: PG_TIMESTAMPTZ_STRING_CODEC_ID, nullable: false },
});

type Lower = (query: AnyQueryAst) => LoweredStatement;

type ContractSignatureDriver = {
  query<Row = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<{ readonly rows: ReadonlyArray<Row> }>;
};

export function mergeInvariants(
  current: readonly string[],
  incoming: readonly string[],
): readonly string[] {
  return [...new Set([...current, ...incoming])].sort();
}

export async function execute(
  lower: Lower,
  driver: ContractSignatureDriver,
  query: AnyQueryAst,
): Promise<readonly Record<string, unknown>[]> {
  const lowered = lower(query);
  const encoded = await encodeControlQueryParams(lowered, query);
  const result = await driver.query(lowered.sql, encoded);
  return result.rows;
}

export type PostgresSignatureDriver = ContractSignatureDriver;
export type PostgresSignatureWriteDriver = SqlControlDriverInstance<'postgres'>;

/** Prisma's own tables are ordinary tables, or partitioned ones should a database partition them. */
const CATALOG_TABLE_EXISTS_SQL = `SELECT 1
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = $1 AND c.relname = $2 AND c.relkind IN ('r', 'p')`;

/** Whether one of Prisma's own tables exists in `schema`, from the catalogues, which list it whatever privileges the role holds on it or its schema; `information_schema.tables` hides a table the role may not use. A database without the schema answers no instead of raising "relation does not exist", and a role that may not read the table gets PostgreSQL's permission error from the read that follows, never a table that seems missing. */
export async function prismaTableExists(
  driver: ContractSignatureDriver,
  table: PrismaTableName | typeof RELEASE_CANDIDATE_MARKER_TABLE,
  schema: string = PRISMA_TABLES_SCHEMA,
): Promise<boolean> {
  const { rows } = await driver.query(CATALOG_TABLE_EXISTS_SQL, [schema, table]);
  return rows.length > 0;
}

/** The columns of a table, from the catalogues, which list them whatever privileges the role holds on the table; `information_schema.columns` lists only columns the role may use. */
const CATALOG_COLUMNS_SQL = `SELECT a.attname AS "column_name"
FROM pg_catalog.pg_attribute a
JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = $1 AND c.relname = $2 AND a.attnum > 0 AND NOT a.attisdropped`;

/** Whether one of Prisma's own tables in `schema` has every column in `columns`, by name, whatever privileges the role holds on it. A role that may not read the table then gets PostgreSQL's permission error from the read that follows, never a table that seems to lack the column. */
export async function prismaTableHasColumns(
  driver: ContractSignatureDriver,
  table: PrismaTableName,
  columns: readonly string[],
  schema: string = PRISMA_TABLES_SCHEMA,
): Promise<boolean> {
  const { rows } = await driver.query<{ readonly column_name: string }>(CATALOG_COLUMNS_SQL, [
    schema,
    table,
  ]);
  const present = new Set(rows.map((row) => row.column_name));
  return columns.every((column) => present.has(column));
}
