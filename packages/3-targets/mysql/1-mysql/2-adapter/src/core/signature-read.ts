import type { ContractSignatureRecord } from '@internal/contract/types';
import type { CliStructuredError } from '@internal/errors/control';
import { withSignatureReadErrorHandling } from '@internal/errors/execution';
import { errorPrismaTablesFromEarlierRelease } from '@internal/family-sql/control';
import { parseContractSignatureRow } from '@internal/family-sql/verify';
import { isPrismaSpace, PRISMA_SPACE_ID } from '@internal/framework-components/control';
import type { ContractSignatureReadResult } from '@internal/sql-relational-core/ast';
import { decodeMysqlDatetime } from '@internal/target-mysql/codecs';
import {
  PRISMA_TABLE_NAMES,
  PRISMA_TABLES_LOCATIONS,
  type PrismaTableName,
  RELEASE_CANDIDATE_TABLE_NAMES,
} from '@internal/target-mysql/contract-free';
import { quoteIdentifier } from '@internal/target-mysql/sql-utils';
import { structuredError } from '@internal/utils/structured-error';

/** What reading the signature needs of a connection: one statement at a time, its rows returned whole. */
export interface ContractSignatureQuery {
  query<Row = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<{ readonly rows: Row[] }>;
}

/**
 * The columns every release of Prisma 8 reads the Prisma space's own row through. A later release may add columns to `prisma_signatures` and change the rest of Prisma's own tables, but never these, so each release recognises the row whatever release brought the database further.
 */
export const PRISMA_SPACE_SIGNATURE_COLUMNS = [
  'space',
  'core_hash',
  'profile_hash',
  'invariants',
] as const;

const SIGNATURE_COLUMNS = [...PRISMA_SPACE_SIGNATURE_COLUMNS, 'signed_at'] as const;

type TableName =
  | PrismaTableName
  | (typeof RELEASE_CANDIDATE_TABLE_NAMES)[keyof typeof RELEASE_CANDIDATE_TABLE_NAMES];

/** Whether the connection's database has the table `name`, compared as the server compares table names. */
export async function tableExists(
  driver: ContractSignatureQuery,
  name: TableName,
): Promise<boolean> {
  const { rows } = await driver.query(
    "SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND TABLE_TYPE = 'BASE TABLE'",
    [name],
  );
  return rows.length > 0;
}

/** Whether one of Prisma's own tables has every column in `columns`, compared without regard to letter case, as MySQL compares column names. */
export async function prismaTableHasColumns(
  driver: ContractSignatureQuery,
  table: PrismaTableName,
  columns: readonly string[],
): Promise<boolean> {
  const { rows } = await driver.query<{ readonly name: string }>(
    'SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
    [table],
  );
  const present = new Set(rows.map((row) => String(row.name).toLowerCase()));
  return columns.every((column) => present.has(column.toLowerCase()));
}

/** A move of Prisma's records out of the release candidates' tables that has not finished: the release candidates' tables still there, and whether this release's tables exist beside them, so a run of the move stopped part way. */
export interface UnfinishedMove {
  readonly left: readonly string[];
  readonly stoppedPartWay: boolean;
}

/**
 * The move of Prisma's records out of the release candidates' `_prisma_marker` and `_prisma_ledger` when it has not finished, or `undefined`. MySQL commits each statement of the `_prisma` space's first migration as it runs, so a run that stopped part way leaves a release candidate's table beside the new ones. The move has finished once `prisma_signatures` has the `_prisma` space's row, which is written after the last statement drops `_prisma_marker`; a release candidate's table seen after that was created again by a release candidate's tool, which creates both tables whenever it changes or signs a database, and holds nothing this release reads.
 */
export async function unfinishedMove(
  driver: ContractSignatureQuery,
): Promise<UnfinishedMove | undefined> {
  const left: string[] = [];
  for (const table of Object.values(RELEASE_CANDIDATE_TABLE_NAMES)) {
    if (await tableExists(driver, table)) left.push(table);
  }
  if (left.length === 0) return undefined;
  const signaturesExist = await tableExists(driver, PRISMA_TABLE_NAMES.signatures);
  if (signaturesExist && (await prismaSpaceRowExists(driver))) return undefined;
  return { left, stoppedPartWay: signaturesExist };
}

async function prismaSpaceRowExists(driver: ContractSignatureQuery): Promise<boolean> {
  if (!(await prismaTableHasColumns(driver, PRISMA_TABLE_NAMES.signatures, ['space']))) {
    return false;
  }
  const { rows } = await driver.query(
    `SELECT 1 AS found FROM ${quoteIdentifier(PRISMA_TABLE_NAMES.signatures)} WHERE ${quoteIdentifier('space')} = ?`,
    [PRISMA_SPACE_ID],
  );
  return rows.length > 0;
}

/** `CONTRACT.PRISMA_SPACE_BEHIND` for a move that has not finished, naming only the release candidates' tables still there. */
export function errorUnfinishedMove(move: UnfinishedMove): CliStructuredError {
  return errorPrismaTablesFromEarlierRelease(
    {
      ...PRISMA_TABLES_LOCATIONS,
      releaseCandidateLocation: releaseCandidateTablesNamed(move.left),
    },
    { stoppedPartWay: move.stoppedPartWay },
  );
}

/** The release candidates' tables as messages name them, ``the table `_prisma_marker` `` or ``the tables `_prisma_marker` and `_prisma_ledger` ``. */
export function releaseCandidateTablesNamed(tables: readonly string[]): string {
  const quoted = tables.map((table) => `\`${table}\``);
  return quoted.length === 1
    ? `the table ${quoted[0]}`
    : `the tables ${quoted.slice(0, -1).join(', ')} and ${quoted.at(-1)}`;
}

export function parseJsonColumn(column: string, text: unknown): unknown {
  if (typeof text !== 'string') return text;
  try {
    return JSON.parse(text);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw structuredError(
      'CONTRACT.SIGNATURE_ROW_CORRUPT',
      `Invalid contract signature row: ${column} is not valid JSON: ${detail}`,
      { meta: { detail }, cause: error },
    );
  }
}

/** A row of `prisma_signatures` as MySQL's text arrives, in the shape the family's signature parser reads: its `signed_at` is the record's `updated_at`. A row read without `signed_at`, as the Prisma space's is, carries the read's time. */
export function decodeMysqlSignatureRow(
  row: Readonly<Record<string, unknown>>,
): ContractSignatureRecord {
  const { signed_at: signedAt, ...columns } = row;
  return parseContractSignatureRow({
    ...columns,
    ...(signedAt === undefined
      ? {}
      : { updated_at: typeof signedAt === 'string' ? decodeMysqlDatetime(signedAt) : signedAt }),
    invariants: parseJsonColumn('invariants', row['invariants']),
  });
}

/**
 * The rows of `prisma_signatures`, of `space` or of every space, or `undefined` when the table does not exist. The rows of every space, which include the Prisma space's, and the Prisma space's own row are read through {@link PRISMA_SPACE_SIGNATURE_COLUMNS} only, so a later major that changes `signed_at` does not break the read; their records carry the read's time as `updatedAt`.
 */
export async function readSignatureRows(
  driver: ContractSignatureQuery,
  space: string | undefined,
): Promise<readonly Readonly<Record<string, unknown>>[] | undefined> {
  if (!(await tableExists(driver, PRISMA_TABLE_NAMES.signatures))) return undefined;
  const columns =
    space === undefined || isPrismaSpace(space)
      ? PRISMA_SPACE_SIGNATURE_COLUMNS
      : SIGNATURE_COLUMNS;
  const select = `SELECT ${columns.map(quoteIdentifier).join(', ')} FROM ${quoteIdentifier(PRISMA_TABLE_NAMES.signatures)}`;
  const { rows } =
    space === undefined
      ? await driver.query(select)
      : await driver.query(`${select} WHERE ${quoteIdentifier('space')} = ?`, [space]);
  return rows;
}

/**
 * The signature of `space`, or why there is none: the table is missing, the space has no row, or the tables are in the form a release candidate of Prisma 8 left them, wholly or by a move that stopped part way, which a command that changes the database brings up to date first. The `_prisma` space's own row is read whatever the release candidates' tables hold, so the space's first migration runs.
 *
 * A `prisma_signatures` that lacks a column the Prisma space's row is read through was not created by Prisma's first migration. For that row it reads as no row, so the phase runs the first migration, whose check of the table's columns stops it and names the table.
 */
export async function readSignatureResult(
  driver: ContractSignatureQuery,
  space: string,
): Promise<ContractSignatureReadResult> {
  return withSignatureReadErrorHandling(
    async () => {
      if (!isPrismaSpace(space) && (await unfinishedMove(driver)) !== undefined) {
        return { kind: 'earlier-release' };
      }
      if (!(await tableExists(driver, PRISMA_TABLE_NAMES.signatures))) return { kind: 'no-table' };
      if (
        isPrismaSpace(space) &&
        !(await prismaTableHasColumns(
          driver,
          PRISMA_TABLE_NAMES.signatures,
          PRISMA_SPACE_SIGNATURE_COLUMNS,
        ))
      ) {
        return { kind: 'absent' };
      }
      const [row] = (await readSignatureRows(driver, space)) ?? [];
      return row === undefined
        ? { kind: 'absent' }
        : { kind: 'present', record: decodeMysqlSignatureRow(row) };
    },
    { space, signatureLocation: PRISMA_TABLE_NAMES.signatures },
  );
}
