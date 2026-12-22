import type { SqlControlDriverInstance } from '@internal/sql-contract/types';
import {
  type AnyQueryAst,
  type LoweredStatement,
  RawExpr,
} from '@internal/sql-relational-core/ast';
import { SQLITE_DATETIME_CODEC_ID } from '@internal/target-sqlite/codec-ids';
import { SQLITE_NOW_EXPRESSION } from '@internal/target-sqlite/codecs';
import {
  datetime,
  integer,
  jsonText,
  PRISMA_TABLE_NAMES,
  type PrismaTableName,
  type RELEASE_CANDIDATE_TABLE_NAMES,
  sqliteTable,
  text,
} from '@internal/target-sqlite/contract-free';
import { blindCast } from '@internal/utils/casts';
import { structuredError } from '@internal/utils/structured-error';
import { encodeControlQueryParams } from './control-codecs';

/** One row per contract space: the hashes of the contract it was signed with, its invariants, and when it was signed. */
export const signatures = sqliteTable(PRISMA_TABLE_NAMES.signatures, {
  space: text(),
  core_hash: text(),
  profile_hash: text(),
  invariants: jsonText(),
  signed_at: datetime(),
});

/** The database's one row of settings: the policies, as the framework stores them. */
export const config = sqliteTable(PRISMA_TABLE_NAMES.config, {
  id: integer(),
  policies: text(),
});

/** The one key `prisma_config` admits, which its first migration's check constraint enforces. */
export const CONFIG_ROW_ID = 1;

/**
 * The columns every release of Prisma 8 reads the Prisma contract space's own row through. A later release may add columns to `prisma_signatures` and change the rest of Prisma's own tables, but never these, so each release recognises the row whatever release brought the database further.
 */
export const PRISMA_CONTRACT_SPACE_SIGNATURE_COLUMNS = [
  signatures.space,
  signatures.core_hash,
  signatures.profile_hash,
  signatures.invariants,
] as const;

/**
 * Writeable subset of `prisma_ledger`. Omits the DB-generated `id`
 * (`INTEGER PRIMARY KEY AUTOINCREMENT`) and `created_at` (default
 * `strftime(...)`).
 */
export const ledger = sqliteTable(PRISMA_TABLE_NAMES.ledger, {
  space: text(),
  migration_name: text(),
  migration_hash: text(),
  origin_core_hash: text({ nullable: true }),
  destination_core_hash: text(),
  operations: jsonText(),
});

/**
 * Read-side handle covering every column of `prisma_ledger`, including
 * the DB-generated `id` (for ORDER BY) and `created_at`.
 */
export const ledgerReadShape = sqliteTable(PRISMA_TABLE_NAMES.ledger, {
  id: integer(),
  space: text(),
  migration_name: text(),
  migration_hash: text(),
  origin_core_hash: text({ nullable: true }),
  destination_core_hash: text(),
  operations: jsonText(),
  created_at: text(),
});

export const NOW = new RawExpr({
  parts: [SQLITE_NOW_EXPRESSION],
  returns: { codecId: SQLITE_DATETIME_CODEC_ID, nullable: false },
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

/** Whether a table exists, by its name compared as SQLite compares it, without regard to the case of ASCII letters. Reads `sqlite_master`, so a missing table answers no instead of raising "no such table". */
export async function tableExists(
  driver: ContractSignatureDriver,
  name:
    | PrismaTableName
    | (typeof RELEASE_CANDIDATE_TABLE_NAMES)[keyof typeof RELEASE_CANDIDATE_TABLE_NAMES],
): Promise<boolean> {
  const { rows } = await driver.query(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1 COLLATE NOCASE",
    [name],
  );
  return rows.length > 0;
}

/** Whether one of Prisma's own tables has every column in `columns`, comparing names as SQLite does, without regard to the case of ASCII letters. */
export async function prismaTableHasColumns(
  driver: ContractSignatureDriver,
  table: PrismaTableName,
  columns: readonly string[],
): Promise<boolean> {
  const { rows } = await driver.query<{ readonly name: string }>(
    'SELECT name FROM pragma_table_info(?1)',
    [table],
  );
  const present = new Set(rows.map((row) => row.name.toLowerCase()));
  return columns.every((column) => present.has(column.toLowerCase()));
}

/** A row of `prisma_signatures` in the form the SQL family's signature parser reads: its `signed_at` is the record's `updated_at`, and its invariants, stored as JSON text, are a list. */
export function decodeSqliteSignatureRow(row: unknown): unknown {
  if (typeof row !== 'object' || row === null || !('invariants' in row)) {
    return row;
  }
  const { signed_at, ...record } = blindCast<
    { readonly invariants: unknown; readonly signed_at?: unknown } & Record<string, unknown>,
    'SQLite signature rows are object-shaped at this boundary'
  >(row);
  const withUpdatedAt = signed_at === undefined ? record : { ...record, updated_at: signed_at };
  if (typeof record.invariants !== 'string') return withUpdatedAt;
  let parsed: unknown;
  try {
    parsed = JSON.parse(record.invariants);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw structuredError(
      'CONTRACT.SIGNATURE_ROW_CORRUPT',
      `Invalid contract signature row: invariants is not valid JSON: ${detail}`,
      { meta: { detail }, cause: err },
    );
  }
  return { ...withUpdatedAt, invariants: parsed };
}

export type SqliteSignatureDriver = ContractSignatureDriver;
export type SqliteSignatureWriteDriver = SqlControlDriverInstance<'sqlite'>;
