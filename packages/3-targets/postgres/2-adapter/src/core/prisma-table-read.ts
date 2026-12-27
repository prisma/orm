import { SqlQueryError } from '@internal/sql-errors';
import {
  PRISMA_TABLES_SCHEMA,
  RELEASE_CANDIDATE_MARKER_TABLE,
  RELEASE_CANDIDATE_PRISMA_TABLES_SCHEMA,
} from '@internal/target-postgres/contract-free';
import type { NextAction } from '@internal/utils/structured-error';
import { type PostgresSignatureDriver, prismaTableExists } from './signature-ledger';

const INSUFFICIENT_PRIVILEGE_SQLSTATE = '42501';

/** One of Prisma's own tables a command reads, and what it records, as the advice for a role that may not read it names them. */
export interface PrismaTableRead {
  readonly location: string;
  readonly records: string;
  readonly refused: (options: {
    readonly why: string;
    readonly space: string | undefined;
    readonly nextActions: readonly NextAction[];
    readonly cause: unknown;
  }) => Error;
}

/** The grants a role needs to read `table`, as the server's refusal names them; both when its message is not recognised, for example in another language. */
function missingReadGrants(
  table: PrismaTableRead,
  message: string,
): {
  readonly text: string;
  readonly count: number;
} {
  const usage = `USAGE on the schema ${PRISMA_TABLES_SCHEMA}`;
  const select = `SELECT on the table ${table.location}`;
  if (/permission denied for schema/i.test(message)) return { text: usage, count: 1 };
  if (/permission denied for (?:table|relation)/i.test(message)) return { text: select, count: 1 };
  return { text: `${usage} and ${select}`, count: 2 };
}

/** A read of one of Prisma's own tables the role may not make names the table and the grant, as the policies read does; any other failure keeps the generic advice. */
export async function withReadAdvice<T>(
  table: PrismaTableRead,
  operation: () => Promise<T>,
  space: string | undefined,
): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (SqlQueryError.is(error) && error.sqlState === INSUFFICIENT_PRIVILEGE_SQLSTATE) {
      const grants = missingReadGrants(table, error.message);
      throw table.refused({
        why: `The role that runs this command may not read the table ${table.location}, which records ${table.records}: ${error.message}`,
        space,
        nextActions: [
          {
            kind: 'user-choice',
            label: `Grant the role that runs this command ${grants.text}, or run the command as a role that has ${grants.count === 1 ? 'it' : 'them'}.`,
          },
        ],
        cause: error,
      });
    }
    throw error;
  }
}

/** Whether the release candidates' table `prisma_contract.marker` is present, which says an earlier release left Prisma's own tables. */
export function releaseCandidateMarkerExists(
  driver: PostgresSignatureDriver,
): () => Promise<boolean> {
  return () =>
    prismaTableExists(
      driver,
      RELEASE_CANDIDATE_MARKER_TABLE,
      RELEASE_CANDIDATE_PRISMA_TABLES_SCHEMA,
    );
}
