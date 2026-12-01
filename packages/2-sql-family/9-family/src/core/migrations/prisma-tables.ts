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
 * Whether Prisma's own tables are in the form an earlier release left them, as `releaseCandidateTablesExist` answers. Each target decides what that means for it, and when to ask.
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

/** Why a space cannot be applied or signed while a run of the `_prisma` space's first migration that stopped part way has left a release candidate's tables, as a SQL target whose statements commit one by one says it. */
export function prismaTablesMoveUnfinishedWhy(locations: PrismaTablesLocations): string {
  return `The first migration of the target's _prisma contract space moves Prisma's own records from ${locations.releaseCandidateLocation}, where the release candidates of Prisma 8 kept them, into ${locations.location}, and a run of it stopped part way. \`prisma db init\`, \`prisma db update\`, \`prisma db migrate\` and \`prisma db sign\` finish it before anything else; code that runs the migration runner or signs a database directly must apply the space first: call bringPrismaSpaceUpToDate on the control client, or, without the control client, applyInstalledContractSpace from @prisma/orm-toolchain/migration-tools/spaces.`;
}

/** The records are in a release candidate's tables, or, when `stoppedPartWay`, a run that moved them into this release's tables stopped part way, and `locations.releaseCandidateLocation` names the release candidate's tables still there. */
export function errorPrismaTablesFromEarlierRelease(
  locations: PrismaTablesLocations,
  options: { readonly stoppedPartWay?: boolean } = {},
): CliStructuredError {
  return errorPrismaSpaceBehind({
    why:
      options.stoppedPartWay === true
        ? `They were being moved from ${locations.releaseCandidateLocation}, where the release candidates of Prisma 8 kept them, into ${locations.location}, and the move stopped part way, so this release cannot read which contract the database matches until it has finished.`
        : `They are in ${locations.releaseCandidateLocation}, where the release candidates of Prisma 8 kept them. This release keeps them in ${locations.location}, so it cannot read which contract the database matches until they are brought up to date.`,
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
