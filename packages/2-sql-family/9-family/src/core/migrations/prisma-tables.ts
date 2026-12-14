import { CliStructuredError, errorPrismaSpaceBehind } from '@internal/errors/control';
import { isPrismaSpace, PRISMA_SPACE_ID } from '@internal/framework-components/control';

/** Where a SQL target keeps Prisma's own tables, and where the release candidates of Prisma 8 kept them, each as messages name it, such as ``the schema `prisma` ``. */
export interface PrismaTablesLocations {
  readonly releaseCandidateLocation: string;
  readonly location: string;
}

/** Why a space cannot be applied or signed before Prisma's own tables exist, as a SQL target's runner and sign path say it. */
export function prismaTablesMissingWhy(locations: PrismaTablesLocations): string {
  return `The tables are created, or moved from ${locations.releaseCandidateLocation} that the release candidates of Prisma 8 used, by applying the target's _prisma contract space, and nothing has applied it to this database. \`prisma db init\`, \`prisma db update\`, \`prisma db migrate\` and \`prisma db sign\` apply it before anything else; code that runs the migration runner or signs a database directly must apply it first: call bringPrismaSpaceUpToDate on the control client, or, without the control client, applyInstalledContractSpace from @prisma/orm-toolchain/migration-tools/spaces.`;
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
 * What `readEarlierRelease` finds of Prisma's own tables in the form an earlier release left them, such as whether they are, or `undefined` without asking. Each target decides what it reads, and when to ask.
 *
 * Never asked for a read of the `_prisma` space's own row or ledger: no earlier release wrote either, and the space's first migration reads them to find it has not run yet.
 */
export async function prismaTablesFromEarlierRelease<Found>(
  space: string | undefined,
  readEarlierRelease: () => Promise<Found>,
): Promise<Found | undefined> {
  if (space !== undefined && isPrismaSpace(space)) return undefined;
  return readEarlierRelease();
}

/** The records are in a release candidate's tables, which `locations.releaseCandidateLocation` names. */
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
