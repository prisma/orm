import type { ContractSignatureRecord } from '@internal/contract/types';
import { withSignatureReadErrorHandling } from '@internal/errors/execution';
import { prismaTablesFromEarlierRelease } from '@internal/family-sql/control';
import { parseContractSignatureRow } from '@internal/family-sql/verify';
import { isPrismaSpace } from '@internal/framework-components/control';
import type { ContractSignatureReadResult } from '@internal/sql-relational-core/ast';
import { decodeMysqlDatetime } from '@internal/target-mysql/codecs';
import {
  PRISMA_SPACE_SIGNATURE_COLUMNS,
  PRISMA_TABLE_NAMES,
} from '@internal/target-mysql/contract-free';
import { quoteIdentifier } from '@internal/target-mysql/sql-utils';
import { structuredError } from '@internal/utils/structured-error';
import {
  type PrismaTablesState,
  type ReleaseCandidateTablesLeft,
  readPrismaTablesState,
  readSignaturesTable,
  type StatementRunner,
} from './prisma-tables-state';

const SIGNATURE_COLUMNS = [...PRISMA_SPACE_SIGNATURE_COLUMNS, 'signed_at'] as const;

/** A read of a space's signature, which for a release candidate's tables still there carries what it found of them, so its error names what that one look saw. */
export type MysqlSignatureReadResult =
  | Exclude<ContractSignatureReadResult, { readonly kind: 'earlier-release' }>
  | { readonly kind: 'earlier-release'; readonly found: ReleaseCandidateTablesLeft };

/** What Prisma's tables say before a read of `space`: for any space but `_prisma`, whether a release candidate's tables are still there too. */
async function readPrismaTablesStateFor(
  driver: StatementRunner,
  space: string | undefined,
): Promise<PrismaTablesState> {
  return (
    (await prismaTablesFromEarlierRelease(space, () => readPrismaTablesState(driver))) ?? {
      signaturesTable: await readSignaturesTable(driver),
      releaseCandidateTablesLeft: undefined,
    }
  );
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
 * The rows of `prisma_signatures`, of `space` or of every space, read once the table is known to exist. The rows of every space, which include the Prisma space's, and the Prisma space's own row are read through {@link PRISMA_SPACE_SIGNATURE_COLUMNS} only, so a later major that changes `signed_at` does not break the read; their records carry the read's time as `updatedAt`.
 */
export async function selectSignatureRows(
  driver: StatementRunner,
  space: string | undefined,
): Promise<readonly Readonly<Record<string, unknown>>[]> {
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
 * A `prisma_signatures` that lacks a column the Prisma space's row is read through, or has it with another data type, was not created by Prisma's first migration. For that row it reads as no row, so the phase runs the first migration, whose check of the table's columns stops it and names the table.
 */
export async function readSignatureResult(
  driver: StatementRunner,
  space: string,
): Promise<MysqlSignatureReadResult> {
  return withSignatureReadErrorHandling(
    async (): Promise<MysqlSignatureReadResult> => {
      const state = await readPrismaTablesStateFor(driver, space);
      if (state.releaseCandidateTablesLeft !== undefined) {
        return { kind: 'earlier-release', found: state.releaseCandidateTablesLeft };
      }
      if (state.signaturesTable !== 'prisma-form' && state.signaturesTable !== 'other') {
        return { kind: 'no-table' };
      }
      if (isPrismaSpace(space) && state.signaturesTable === 'other') return { kind: 'absent' };
      const [row] = await selectSignatureRows(driver, space);
      return row === undefined
        ? { kind: 'absent' }
        : { kind: 'present', record: decodeMysqlSignatureRow(row) };
    },
    { space, signatureLocation: PRISMA_TABLE_NAMES.signatures },
  );
}
