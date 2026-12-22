import { withSignatureReadErrorHandling } from '@internal/errors/execution';
import { unlessPrismaContractSpace } from '@internal/family-sql/prisma-tables';
import { parseContractSignatureRow } from '@internal/family-sql/verify';
import { isPrismaContractSpace } from '@internal/framework-components/control';
import type {
  AnyQueryAst,
  ContractSignatureReadResult,
  LoweredStatement,
} from '@internal/sql-relational-core/ast';
import {
  PRISMA_TABLE_NAMES,
  RELEASE_CANDIDATE_TABLE_NAMES,
} from '@internal/target-sqlite/contract-free';
import {
  decodeSqliteSignatureRow,
  execute,
  PRISMA_CONTRACT_SPACE_SIGNATURE_COLUMNS,
  prismaTableHasColumns,
  type SqliteSignatureDriver,
  signatures,
  tableExists,
} from './signature-ledger';

export const SQLITE_SIGNATURES_TABLE = PRISMA_TABLE_NAMES.signatures;

/** Whether the release candidates' table `_prisma_marker` is present, which says an earlier release left Prisma's own tables. */
export function releaseCandidateMarkerExists(
  driver: SqliteSignatureDriver,
): () => Promise<boolean> {
  return () => tableExists(driver, RELEASE_CANDIDATE_TABLE_NAMES.signaturesAndPolicies);
}

/**
 * A `prisma_signatures` that lacks a column the Prisma contract space's row is read through was not created by Prisma's first migration. For that row it reads as no row, so the phase runs the first migration, whose check of the table's columns stops it and names the table.
 */
async function readSignatureResult(
  driver: SqliteSignatureDriver,
  lower: (query: AnyQueryAst) => LoweredStatement,
  space: string,
): Promise<ContractSignatureReadResult> {
  if (!(await tableExists(driver, PRISMA_TABLE_NAMES.signatures))) {
    return (await unlessPrismaContractSpace(space, releaseCandidateMarkerExists(driver)))
      ? { kind: 'earlier-contract' }
      : { kind: 'no-table' };
  }

  if (
    isPrismaContractSpace(space) &&
    !(await prismaTableHasColumns(
      driver,
      PRISMA_TABLE_NAMES.signatures,
      PRISMA_CONTRACT_SPACE_SIGNATURE_COLUMNS.map((column) => column.columnName),
    ))
  ) {
    return { kind: 'absent' };
  }

  const selected = isPrismaContractSpace(space)
    ? [signatures.core_hash, signatures.profile_hash, signatures.invariants]
    : [signatures.core_hash, signatures.profile_hash, signatures.signed_at, signatures.invariants];
  const result = await execute(
    lower,
    driver,
    signatures
      .select(...selected)
      .where(signatures.space.eq(space))
      .build(),
  );
  const row = result[0];
  if (!row) return { kind: 'absent' };
  return {
    kind: 'present',
    record: parseContractSignatureRow(decodeSqliteSignatureRow(row)),
  };
}

export function readSqliteSignature(
  driver: SqliteSignatureDriver,
  lower: (query: AnyQueryAst) => LoweredStatement,
  space: string,
): Promise<ContractSignatureReadResult> {
  return withSignatureReadErrorHandling(() => readSignatureResult(driver, lower, space), {
    space,
    signatureLocation: SQLITE_SIGNATURES_TABLE,
  });
}
