import { CliStructuredError, errorPrismaContractSpaceBehind } from '@internal/errors/control';
import {
  isPrismaContractSpace,
  type MigrationRunnerFailure,
  migrationRunnerFailure,
  PRISMA_CONTRACT_SPACE_ID,
} from '@internal/framework-components/control';

/** Where a SQL target keeps Prisma's own tables, and where the release candidates of Prisma 8 kept them, each as messages name it, such as ``the schema `prisma` ``. */
export interface PrismaTablesLocations {
  readonly releaseCandidateLocation: string;
  readonly location: string;
}

/** Why a space cannot be applied or signed before Prisma's own tables exist, as a SQL target's runner and sign path say it. */
function prismaTablesMissingWhy(locations: PrismaTablesLocations): string {
  return `The tables are created, or moved from ${locations.releaseCandidateLocation} that the release candidates of Prisma 8 used, by applying the target's _prisma contract space, and nothing has applied it to this database. \`prisma db init\`, \`prisma db update\`, \`prisma db migrate\` and \`prisma db sign\` apply it before anything else; code that runs the migration runner or signs a database directly must apply it first: call bringPrismaContractSpaceUpToDate on the control client, or, without the control client, applyInstalledContractSpace from @prisma/orm-toolchain/migration-tools/spaces.`;
}

/** Tables a release candidate of Prisma 8 kept its records in, as messages name them: ``the table `_prisma_marker` `` or ``the tables `_prisma_marker` and `_prisma_ledger` ``. */
function releaseCandidateTablesNamed(tables: readonly string[]): string {
  const quoted = tables.map((table) => `\`${table}\``);
  return quoted.length === 1
    ? `the table ${quoted[0]}`
    : `the tables ${quoted.slice(0, -1).join(', ')} and ${quoted.at(-1)}`;
}

/** The summary of a failure that names the missing tables, each as the target writes its name. */
function prismaTablesMissingSummary(missing: readonly string[]): string {
  const listed =
    missing.length > 1
      ? `${missing.slice(0, -1).join(', ')} and ${missing.at(-1)}`
      : (missing[0] ?? '');
  return `Prisma's own tables are missing from this database: ${listed} ${missing.length > 1 ? 'do' : 'does'} not exist.`;
}

/**
 * What `read` finds, or `undefined` without running it when the read is for the `_prisma` space. A target asks this way about Prisma's own tables in the form an earlier release left them: no earlier release wrote the `_prisma` space's row or ledger, and the space's first migration reads them to find it has not run yet.
 */
export async function unlessPrismaContractSpace<Found>(
  space: string | undefined,
  read: () => Promise<Found>,
): Promise<Found | undefined> {
  if (space !== undefined && isPrismaContractSpace(space)) return undefined;
  return read();
}

/** The records are still where the Prisma contract space's earlier contract, the release candidates', kept them: in `releaseCandidateTablesFound` when the target finds them table by table, which the message names alone, otherwise where `locations.releaseCandidateLocation` says. */
export function errorPrismaTablesAtEarlierContract(
  locations: PrismaTablesLocations,
  releaseCandidateTablesFound?: readonly string[],
): CliStructuredError {
  const found =
    releaseCandidateTablesFound === undefined || releaseCandidateTablesFound.length === 0
      ? locations.releaseCandidateLocation
      : releaseCandidateTablesNamed(releaseCandidateTablesFound);
  return errorPrismaContractSpaceBehind({
    why: `The database still has ${found}, where the release candidates of Prisma 8 kept them, and Prisma has not yet moved them to where this release keeps them, ${locations.location}. Until it has, this release cannot read which contract the database matches.`,
    meta: { spaceId: PRISMA_CONTRACT_SPACE_ID },
  });
}

/** What to tell about Prisma's own tables missing: the tables, as the target writes their names, where the target keeps them, and where it keeps the signatures. */
export interface PrismaTablesMissing {
  readonly missing: readonly string[];
  readonly locations: PrismaTablesLocations;
  readonly signatureLocation: string;
}

/** A SQL target's migration runner refusing to apply a space before Prisma's own tables exist. */
export function prismaTablesMissingFailure(
  options: PrismaTablesMissing,
): MigrationRunnerFailure & { readonly code: 'MIGRATION.PRISMA_TABLES_MISSING' } {
  return migrationRunnerFailure(
    'MIGRATION.PRISMA_TABLES_MISSING',
    prismaTablesMissingSummary(options.missing),
    {
      why: prismaTablesMissingWhy(options.locations),
      meta: { signatureLocation: options.signatureLocation },
    },
  );
}

/** Writing a signature row before Prisma's own tables exist, as the migration runner refuses to do with the same code. */
export function errorPrismaTablesMissing(options: PrismaTablesMissing): CliStructuredError {
  return new CliStructuredError(
    'MIGRATION.PRISMA_TABLES_MISSING',
    prismaTablesMissingSummary(options.missing),
    {
      why: prismaTablesMissingWhy(options.locations),
      nextActions: [
        {
          kind: 'user-choice',
          label:
            "Bring Prisma's own tables up to date, which the command does before its usual work, with `{bin} db sign`, and the --db and --config that you gave, if any",
        },
        {
          kind: 'user-choice',
          label:
            "Or bring Prisma's own tables up to date, which the command does before its usual work, with `{bin} db migrate`, and the --db and --config that you gave, if any",
        },
        {
          kind: 'user-choice',
          label:
            "Or bring Prisma's own tables up to date, which the command does before its usual work, with `{bin} db init`, and the --db and --config that you gave, if any",
        },
        {
          kind: 'user-choice',
          label:
            "Or bring Prisma's own tables up to date, which the command does before its usual work, with `{bin} db update`, and the --db and --config that you gave, if any",
        },
        {
          kind: 'user-choice',
          label: 'Or call bringPrismaContractSpaceUpToDate on the control client before signing.',
        },
      ],
      meta: { signatureLocation: options.signatureLocation },
    },
  );
}
