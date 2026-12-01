import { CliStructuredError, errorPrismaSpaceBehind } from '@internal/errors/control';
import { isPrismaSpace, PRISMA_SPACE_ID } from '@internal/framework-components/control';

/**
 * Where a SQL target keeps Prisma's own tables, and where the release candidates of Prisma 8 kept them, as messages name them. `releaseCandidateLocation` and `location` complete "They are in …" and "This release keeps them in …"; `releaseCandidateSource` completes "moved from …".
 */
export interface PrismaTablesLocations {
  readonly releaseCandidateLocation: string;
  readonly releaseCandidateSource: string;
  readonly location: string;
}

/** Why a space cannot be applied or signed before Prisma's own tables exist, as a SQL target's runner and sign path say it. */
export function prismaTablesMissingWhy(locations: PrismaTablesLocations): string {
  return `The tables are created, or moved from ${locations.releaseCandidateSource} that the release candidates of Prisma 8 used, by applying the target's _prisma contract space, and nothing has applied it to this database. \`prisma db init\`, \`prisma db update\`, \`prisma db migrate\` and \`prisma db sign\` apply it before anything else; code that runs the migration runner or signs a database directly must apply it first: call bringPrismaSpaceUpToDate on the control client, or, without the control client, applyInstalledContractSpace from @prisma/orm-toolchain/migration-tools/spaces.`;
}

/** The summary of a failure that names the missing tables, each as the target writes its name. */
export function prismaTablesMissingSummary(missing: readonly string[]): string {
  const listed =
    missing.length > 1
      ? `${missing.slice(0, -1).join(', ')} and ${missing.at(-1)}`
      : (missing[0] ?? '');
  return `Prisma's own tables are missing from this database: ${listed} ${missing.length > 1 ? 'do' : 'does'} not exist.`;
}

/**
 * Whether Prisma's own tables are in the form an earlier release left them, as `releaseCandidateTablesExist` answers. Asked only once a table this release reads was not found.
 *
 * Never for a read of the `_prisma` space's own row or ledger: no earlier release wrote either, and the space's first migration reads them to find it has not run yet.
 */
export async function prismaTablesFromEarlierRelease(
  space: string | undefined,
  releaseCandidateTablesExist: () => Promise<boolean>,
): Promise<boolean> {
  if (space !== undefined && isPrismaSpace(space)) return false;
  return releaseCandidateTablesExist();
}

export function errorPrismaTablesFromEarlierRelease(
  locations: PrismaTablesLocations,
): CliStructuredError {
  return errorPrismaSpaceBehind({
    why: `They are in ${locations.releaseCandidateLocation}, where the release candidates of Prisma 8 kept them. This release keeps them in ${locations.location}, so it cannot read which contract the database matches until they are brought up to date.`,
    meta: { spaceId: PRISMA_SPACE_ID, situation: 'releaseCandidateSchema' },
  });
}

/** Writing a signature row before Prisma's own tables exist, as the migration runner refuses to do with the same code. */
export function errorPrismaTablesMissing(options: {
  readonly missing: readonly string[];
  readonly locations: PrismaTablesLocations;
  readonly signatureLocation: string;
}): CliStructuredError {
  return new CliStructuredError(
    'MIGRATION.PRISMA_TABLES_MISSING',
    prismaTablesMissingSummary(options.missing),
    {
      why: prismaTablesMissingWhy(options.locations),
      fix: "Run `{bin} db sign`, `{bin} db migrate`, `{bin} db init` or `{bin} db update`, which bring Prisma's own tables up to date first, or call bringPrismaSpaceUpToDate on the control client before signing.",
      meta: { signatureLocation: options.signatureLocation },
    },
  );
}
