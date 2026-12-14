import { type CliStructuredError, errorPrismaSpaceBehind } from '@internal/errors/control';
import { errorPrismaTablesFromEarlierRelease } from '@internal/family-sql/control';
import { PRISMA_SPACE_ID } from '@internal/framework-components/control';
import { PRISMA_TABLE_NAMES, PRISMA_TABLES_LOCATIONS } from '@internal/target-mysql/contract-free';
import type { ReleaseCandidateTablesLeft } from '../prisma-tables-state';

/** The release candidates' tables as messages name them, ``the table `_prisma_marker` `` or ``the tables `_prisma_marker` and `_prisma_ledger` ``. */
function releaseCandidateTablesNamed(tables: readonly string[]): string {
  const quoted = tables.map((table) => `\`${table}\``);
  return quoted.length === 1
    ? `the table ${quoted[0]}`
    : `the tables ${quoted.slice(0, -1).join(', ')} and ${quoted.at(-1)}`;
}

/** `CONTRACT.PRISMA_SPACE_BEHIND` for a release candidate's tables still there while the move out of them has not finished, or may not have, naming only those tables. */
export function errorReleaseCandidateTablesLeft(
  found: ReleaseCandidateTablesLeft,
): CliStructuredError {
  const left = releaseCandidateTablesNamed(found.tablesLeft);
  const { location } = PRISMA_TABLES_LOCATIONS;
  switch (found.progress) {
    case 'not-started':
      return errorPrismaTablesFromEarlierRelease({
        ...PRISMA_TABLES_LOCATIONS,
        releaseCandidateLocation: left,
      });
    case 'stopped-part-way':
      return errorPrismaSpaceBehind({
        why: `They were being moved from ${left}, where the release candidates of Prisma 8 kept them, into ${location}, and the move stopped part way, so this release cannot read which contract the database matches until it has finished.`,
        meta: { spaceId: PRISMA_SPACE_ID, situation: 'releaseCandidateSchema' },
      });
    case 'cannot-tell':
      return errorPrismaSpaceBehind({
        why: `This role may not read \`${PRISMA_TABLE_NAMES.signatures}\`, so this release cannot tell whether they are still in ${left}, where the release candidates of Prisma 8 kept them, or a command of this release has already moved them into ${location} and a release candidate's tool created ${left} again. Either way, this release reads them only from ${location}: once the command that brings the database up to date has run, grant this role SELECT on ${location}, and revoke its grants on ${left}.`,
        meta: { spaceId: PRISMA_SPACE_ID, situation: 'releaseCandidateSchema' },
      });
  }
}
