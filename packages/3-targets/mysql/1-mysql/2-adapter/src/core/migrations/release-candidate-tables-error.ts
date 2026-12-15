import type { CliStructuredError } from '@internal/errors/control';
import { errorPrismaTablesFromEarlierRelease } from '@internal/family-sql/control';
import { PRISMA_TABLES_LOCATIONS } from '@internal/target-mysql/contract-free';

/** The tables of the Prisma contract space's earlier contract as messages name them, ``the table `_prisma_marker` `` or ``the tables `_prisma_marker` and `_prisma_ledger` ``. */
function releaseCandidateTablesNamed(tables: readonly string[]): string {
  const quoted = tables.map((table) => `\`${table}\``);
  return quoted.length === 1
    ? `the table ${quoted[0]}`
    : `the tables ${quoted.slice(0, -1).join(', ')} and ${quoted.at(-1)}`;
}

/** `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND` for the tables of the Prisma contract space's earlier contract still there, naming only those tables. */
export function errorReleaseCandidateTablesLeft(tablesLeft: readonly string[]): CliStructuredError {
  return errorPrismaTablesFromEarlierRelease({
    ...PRISMA_TABLES_LOCATIONS,
    releaseCandidateLocation: releaseCandidateTablesNamed(tablesLeft),
  });
}
