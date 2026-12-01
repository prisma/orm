import { CliStructuredError, errorPrismaSpaceBehind } from '@internal/errors/control';
import { isPrismaSpace, PRISMA_SPACE_ID } from '@internal/framework-components/control';
import type { AnyQueryAst, LoweredStatement } from '@internal/sql-relational-core/ast';
import {
  PRISMA_TABLE_NAMES,
  PRISMA_TABLES_MISSING_WHY,
  type PrismaTableName,
  prismaTablesMissingSummary,
  RELEASE_CANDIDATE_TABLE_NAMES,
} from '@internal/target-sqlite/contract-free';
import { tableExists } from './signature-ledger';

type Lower = (query: AnyQueryAst) => LoweredStatement;

type Driver = {
  query<Row = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<{ readonly rows: ReadonlyArray<Row> }>;
};

/**
 * Whether Prisma's own tables are in the form an earlier release left them: the release candidates' table `_prisma_marker` is present. Asked only once a table this release reads was not found.
 *
 * Never for a read of the `_prisma` space's own row or ledger: no earlier release wrote either, and the space's first migration reads them to find it has not run yet.
 */
export async function prismaTablesFromEarlierRelease(
  lower: Lower,
  driver: Driver,
  space: string | undefined,
): Promise<boolean> {
  if (space !== undefined && isPrismaSpace(space)) return false;
  return tableExists(lower, driver, RELEASE_CANDIDATE_TABLE_NAMES.signatures);
}

export function errorPrismaTablesFromEarlierRelease(): CliStructuredError {
  return errorPrismaSpaceBehind({
    why: `They are in the tables \`${RELEASE_CANDIDATE_TABLE_NAMES.signatures}\` and \`${RELEASE_CANDIDATE_TABLE_NAMES.ledger}\`, where the release candidates of Prisma 8 kept them. This release keeps them in \`${PRISMA_TABLE_NAMES.signatures}\`, \`${PRISMA_TABLE_NAMES.config}\` and \`${PRISMA_TABLE_NAMES.ledger}\`, so it cannot read which contract the database matches until they are brought up to date.`,
    meta: { spaceId: PRISMA_SPACE_ID, situation: 'releaseCandidateSchema' },
  });
}

/** Writing a signature row before Prisma's own tables exist, as the migration runner refuses to do with the same code. */
export function errorPrismaTablesMissing(
  missing: readonly PrismaTableName[],
  signatureLocation: string,
): CliStructuredError {
  return new CliStructuredError(
    'MIGRATION.PRISMA_TABLES_MISSING',
    prismaTablesMissingSummary(missing),
    {
      why: PRISMA_TABLES_MISSING_WHY,
      fix: "Run `{bin} db sign`, `{bin} db migrate`, `{bin} db init` or `{bin} db update`, which bring Prisma's own tables up to date first, or call bringPrismaSpaceUpToDate on the control client before signing.",
      meta: { signatureLocation },
    },
  );
}
