import {
  errorSignatureReadFailed,
  errorSignatureRowCorrupt,
  rethrowSignatureReadError,
  withSignatureReadErrorHandling,
} from '@internal/errors/execution';
import { unlessPrismaContractSpace } from '@internal/family-sql/prisma-tables';
import { parseContractSignatureRow } from '@internal/family-sql/verify';
import { APP_SPACE_ID, isPrismaContractSpace } from '@internal/framework-components/control';
import type {
  AnyQueryAst,
  ContractSignatureReadResult,
  LoweredStatement,
} from '@internal/sql-relational-core/ast';
import { PRISMA_TABLE_NAMES, prismaTableLocation } from '@internal/target-postgres/contract-free';
import { parsePostgresListText } from '@internal/target-postgres/list-decoder';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import {
  type PrismaTableRead,
  releaseCandidateMarkerExists,
  withReadAdvice,
} from './prisma-table-read';
import {
  execute,
  type PostgresSignatureDriver,
  PRISMA_CONTRACT_SPACE_SIGNATURE_COLUMNS,
  prismaTableExists,
  prismaTableHasColumns,
  signatures,
} from './signature-ledger';

export const POSTGRES_SIGNATURES_TABLE = prismaTableLocation(PRISMA_TABLE_NAMES.signatures);

export const SIGNATURES_READ: PrismaTableRead = {
  location: POSTGRES_SIGNATURES_TABLE,
  records: 'the contract signatures',
  refused: ({ space, ...rest }) =>
    errorSignatureReadFailed({
      ...rest,
      space: space ?? APP_SPACE_ID,
      signatureLocation: POSTGRES_SIGNATURES_TABLE,
    }),
};

function signatureRowDecodeWhy(detail: string): string {
  return `Invalid contract signature row: ${detail}`;
}

/** A row of `prisma.signatures` in the form the SQL family's signature parser reads, whose `updated_at` is the row's `signed_at`. */
export function decodePostgresSignatureRow(row: unknown, space: string): Record<string, unknown> {
  if (typeof row !== 'object' || row === null) {
    const cause = new TypeError(`expected object signature row, got ${typeof row}`);
    throw errorSignatureRowCorrupt({
      why: signatureRowDecodeWhy(cause.message),
      space,
      signatureLocation: POSTGRES_SIGNATURES_TABLE,
      cause,
    });
  }
  const { signed_at, invariants, ...record } = blindCast<
    { readonly invariants: unknown; readonly signed_at?: unknown } & Record<string, unknown>,
    'Postgres signature rows are object-shaped at this boundary'
  >(row);
  try {
    return {
      ...record,
      ...ifDefined('updated_at', signed_at),
      invariants: parsePostgresListText(invariants),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw errorSignatureRowCorrupt({
      why: signatureRowDecodeWhy(message),
      space,
      signatureLocation: POSTGRES_SIGNATURES_TABLE,
      cause: error,
    });
  }
}

/**
 * A signatures table in `prisma` that lacks a column the Prisma contract space's row is read through was not created by Prisma's first migration. For that row it reads as no row, so the phase runs the first migration, whose check of the table's columns stops it and names the table.
 */
async function readSignatureResult(
  driver: PostgresSignatureDriver,
  lower: (query: AnyQueryAst) => LoweredStatement,
  space: string,
): Promise<ContractSignatureReadResult> {
  if (!(await prismaTableExists(driver, PRISMA_TABLE_NAMES.signatures))) {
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
  const signature = signatures
    .select(...selected)
    .where(signatures.space.eq(space))
    .build();
  const result = await execute(lower, driver, signature);
  const row = result[0];
  if (!row) return { kind: 'absent' };
  try {
    const decodedRow = decodePostgresSignatureRow(row, space);
    return { kind: 'present', record: parseContractSignatureRow(decodedRow) };
  } catch (error) {
    rethrowSignatureReadError(error, { space, signatureLocation: POSTGRES_SIGNATURES_TABLE });
  }
}

export function readPostgresSignature(
  driver: PostgresSignatureDriver,
  lower: (query: AnyQueryAst) => LoweredStatement,
  space: string,
): Promise<ContractSignatureReadResult> {
  return withSignatureReadErrorHandling(
    () => withReadAdvice(SIGNATURES_READ, () => readSignatureResult(driver, lower, space), space),
    { space, signatureLocation: POSTGRES_SIGNATURES_TABLE },
  );
}
