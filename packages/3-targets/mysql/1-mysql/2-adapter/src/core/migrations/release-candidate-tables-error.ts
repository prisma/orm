import type { CliStructuredError } from '@internal/errors/control';
import {
  errorPrismaTablesAtEarlierContract,
  releaseCandidateTablesNamed,
} from '@internal/family-sql/control';
import { PRISMA_TABLES_LOCATIONS } from '@internal/target-mysql/contract-free';

/** `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND` for the tables of the Prisma contract space's earlier contract still there, naming only those tables. */
export function errorReleaseCandidateTablesLeft(tablesLeft: readonly string[]): CliStructuredError {
  return errorPrismaTablesAtEarlierContract({
    ...PRISMA_TABLES_LOCATIONS,
    releaseCandidateLocation: releaseCandidateTablesNamed(tablesLeft),
  });
}
