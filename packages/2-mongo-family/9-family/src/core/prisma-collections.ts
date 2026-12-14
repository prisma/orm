import { CliStructuredError } from '@internal/errors/control';

/** The summary of a failure that names Prisma's missing collections. */
export function prismaCollectionsMissingSummary(missing: readonly string[]): string {
  const listed =
    missing.length > 1
      ? `${missing.slice(0, -1).join(', ')} and ${missing.at(-1)}`
      : (missing[0] ?? '');
  return `Prisma's own collections are missing from this database: ${listed} ${missing.length > 1 ? 'do' : 'does'} not exist.`;
}

/** Why a space cannot be applied or signed before Prisma's own collections exist. */
export const PRISMA_COLLECTIONS_MISSING_WHY =
  "The collections are created, or moved from the collection `_prisma_migrations` that the release candidates of Prisma 8 used, by applying the target's _prisma contract space, and nothing has applied it to this database. MongoDB creates a collection on its first write, so writing a contract signature first would create one Prisma could not later take as its own. `prisma db init`, `prisma db update`, `prisma db migrate` and `prisma db sign` apply the space before anything else; code that runs the migration runner or signs a database directly must apply it first: call bringPrismaSpaceUpToDate on the control client, or, without the control client, applyInstalledContractSpace from @prisma/orm-toolchain/migration-tools/spaces.";

/** Writing a contract signature before Prisma's own collections exist, as the migration runner refuses to do with the same code. */
export function errorPrismaCollectionsMissing(options: {
  readonly missing: readonly string[];
  readonly signatureLocation: string;
}): CliStructuredError {
  return new CliStructuredError(
    'MIGRATION.PRISMA_TABLES_MISSING',
    prismaCollectionsMissingSummary(options.missing),
    {
      why: PRISMA_COLLECTIONS_MISSING_WHY,
      fix: "Run `{bin} db sign`, `{bin} db migrate`, `{bin} db init` or `{bin} db update`, which bring Prisma's own collections up to date first, or call bringPrismaSpaceUpToDate on the control client before signing.",
      meta: { signatureLocation: options.signatureLocation },
    },
  );
}
