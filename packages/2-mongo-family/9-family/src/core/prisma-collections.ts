import { CliStructuredError, errorPrismaContractSpaceBehind } from '@internal/errors/control';
import {
  type MigrationRunnerFailure,
  migrationRunnerFailure,
  PRISMA_CONTRACT_SPACE_ID,
} from '@internal/framework-components/control';

/** Where a MongoDB target keeps Prisma's own collections, and where the release candidates of Prisma 8 kept them, each as messages name it, such as ``the collection `_prisma_migrations` ``. */
export interface PrismaCollectionsLocations {
  readonly releaseCandidateLocation: string;
  readonly location: string;
}

/** The summary of a failure that names Prisma's missing collections. */
function prismaCollectionsMissingSummary(missing: readonly string[]): string {
  const listed =
    missing.length > 1
      ? `${missing.slice(0, -1).join(', ')} and ${missing.at(-1)}`
      : (missing[0] ?? '');
  return `Prisma's own collections are missing from this database: ${listed} ${missing.length > 1 ? 'do' : 'does'} not exist.`;
}

/** Why a space cannot be applied or signed before Prisma's own collections exist, as a MongoDB target's runner and sign path say it. */
function prismaCollectionsMissingWhy(locations: PrismaCollectionsLocations): string {
  return `The collections ${locations.location} are created, or moved from ${locations.releaseCandidateLocation} that the release candidates of Prisma 8 used, by applying the target's _prisma contract space, and nothing has applied it to this database. MongoDB creates a collection on its first write, so writing a contract signature first would create one Prisma could not later take as its own. \`prisma db init\`, \`prisma db update\`, \`prisma db migrate\` and \`prisma db sign\` apply the space before anything else; code that runs the migration runner or signs a database directly must apply it first: call bringPrismaContractSpaceUpToDate on the control client, or, without the control client, applyInstalledContractSpace from @prisma/orm-toolchain/migration-tools/spaces.`;
}

/** What to tell about Prisma's own collections missing: the collections, where the target keeps them, and where it keeps the signatures. */
export interface PrismaCollectionsMissing {
  readonly missing: readonly string[];
  readonly locations: PrismaCollectionsLocations;
  readonly signatureLocation: string;
}

/** A MongoDB target's migration runner refusing to apply a space before Prisma's own collections exist. */
export function prismaCollectionsMissingFailure(
  options: PrismaCollectionsMissing,
): MigrationRunnerFailure & { readonly code: 'MIGRATION.PRISMA_TABLES_MISSING' } {
  return migrationRunnerFailure(
    'MIGRATION.PRISMA_TABLES_MISSING',
    prismaCollectionsMissingSummary(options.missing),
    {
      why: prismaCollectionsMissingWhy(options.locations),
      meta: { signatureLocation: options.signatureLocation },
    },
  );
}

/** Writing a contract signature before Prisma's own collections exist, as the migration runner refuses to do with the same code. */
export function errorPrismaCollectionsMissing(
  options: PrismaCollectionsMissing,
): CliStructuredError {
  return new CliStructuredError(
    'MIGRATION.PRISMA_TABLES_MISSING',
    prismaCollectionsMissingSummary(options.missing),
    {
      why: prismaCollectionsMissingWhy(options.locations),
      nextActions: [
        {
          kind: 'user-choice',
          label:
            "Bring Prisma's own collections up to date, which the command does before its usual work, with `{bin} db sign`, and the --db and --config that you gave, if any",
        },
        {
          kind: 'user-choice',
          label:
            "Or bring Prisma's own collections up to date, which the command does before its usual work, with `{bin} db migrate`, and the --db and --config that you gave, if any",
        },
        {
          kind: 'user-choice',
          label:
            "Or bring Prisma's own collections up to date, which the command does before its usual work, with `{bin} db init`, and the --db and --config that you gave, if any",
        },
        {
          kind: 'user-choice',
          label:
            "Or bring Prisma's own collections up to date, which the command does before its usual work, with `{bin} db update`, and the --db and --config that you gave, if any",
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

/** The records are still where the Prisma contract space's earlier contract, the release candidates', kept them, which `locations.releaseCandidateLocation` names. */
export function errorPrismaCollectionsAtEarlierContract(
  locations: PrismaCollectionsLocations,
): CliStructuredError {
  return errorPrismaContractSpaceBehind({
    why: `The database still has ${locations.releaseCandidateLocation}, where the release candidates of Prisma 8 kept them, and Prisma has not yet moved them to where this release keeps them, the collections ${locations.location}. Until it has, this release cannot read which contract the database matches.`,
    meta: { spaceId: PRISMA_CONTRACT_SPACE_ID },
  });
}
