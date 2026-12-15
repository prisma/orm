import type { PrismaTablesLocations } from '@internal/family-sql/control';

/** The tables the MySQL target keeps Prisma's own records in, which the first migration of the `_prisma` contract space creates. MySQL has no schema inside a database to hold them, so they sit beside the application's tables. */
export const PRISMA_TABLE_NAMES = {
  signatures: 'prisma_signatures',
  config: 'prisma_config',
  ledger: 'prisma_ledger',
} as const;

export type PrismaTableName = (typeof PRISMA_TABLE_NAMES)[keyof typeof PRISMA_TABLE_NAMES];

/**
 * The columns of `prisma_signatures` every release of Prisma 8 reads the Prisma contract space's own row through. A later release may add columns to `prisma_signatures` and change the rest of Prisma's own tables, but never these, so each release recognises the row whatever release brought the database further.
 */
export const PRISMA_CONTRACT_SPACE_SIGNATURE_COLUMNS = [
  'space',
  'core_hash',
  'profile_hash',
  'invariants',
] as const;

/** The tables the release candidates of Prisma 8 kept Prisma's own records in, which the first migration of the `_prisma` contract space moves into {@link PRISMA_TABLE_NAMES} and drops. */
export const RELEASE_CANDIDATE_TABLE_NAMES = {
  signaturesAndPolicies: '_prisma_marker',
  ledger: '_prisma_ledger',
} as const;

export type ReleaseCandidateTableName =
  (typeof RELEASE_CANDIDATE_TABLE_NAMES)[keyof typeof RELEASE_CANDIDATE_TABLE_NAMES];

/** Every table Prisma keeps, or the release candidates of Prisma 8 kept, its own records in. Asked through {@link isReservedTableName}, which ignores letter case. */
const RESERVED_TABLE_NAMES: ReadonlySet<string> = new Set([
  ...Object.values(PRISMA_TABLE_NAMES),
  ...Object.values(RELEASE_CANDIDATE_TABLE_NAMES),
]);

/**
 * Whether `table` takes one of the names Prisma keeps, or the release candidates of Prisma 8 kept, its own records in, without regard to the case of ASCII letters. Introspection leaves such tables out, and a contract space other than `_prisma` may not declare them. MySQL compares table names by letter case only on a server whose `lower_case_table_names` is 0, so a project could not keep such a table on a server set otherwise.
 */
export function isReservedTableName(table: string): boolean {
  const lower = table.toLowerCase();
  return RESERVED_TABLE_NAMES.has(lower);
}

/** Where messages say the MySQL target keeps Prisma's own tables, and where the release candidates of Prisma 8 kept them. */
export const PRISMA_TABLES_LOCATIONS: PrismaTablesLocations = {
  releaseCandidateLocation: `the tables \`${RELEASE_CANDIDATE_TABLE_NAMES.signaturesAndPolicies}\` and \`${RELEASE_CANDIDATE_TABLE_NAMES.ledger}\``,
  location: `\`${PRISMA_TABLE_NAMES.signatures}\`, \`${PRISMA_TABLE_NAMES.config}\` and \`${PRISMA_TABLE_NAMES.ledger}\``,
};
