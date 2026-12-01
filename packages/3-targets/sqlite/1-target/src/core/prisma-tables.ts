/** The tables the SQLite target keeps Prisma's own records in, which the first migration of the `_prisma` contract space creates. */
export const PRISMA_TABLE_NAMES = {
  signatures: 'prisma_signatures',
  config: 'prisma_config',
  ledger: 'prisma_ledger',
} as const;

export type PrismaTableName = (typeof PRISMA_TABLE_NAMES)[keyof typeof PRISMA_TABLE_NAMES];

/** The tables the release candidates of Prisma 8 kept Prisma's own records in, which the first migration of the `_prisma` contract space moves into {@link PRISMA_TABLE_NAMES} and drops. */
export const RELEASE_CANDIDATE_TABLE_NAMES = {
  signaturesAndPolicies: '_prisma_marker',
  ledger: '_prisma_ledger',
} as const;

/** Every table Prisma keeps, or the release candidates of Prisma 8 kept, its own records in. Introspection leaves them out, and a contract space other than `_prisma` may not declare them. */
export const RESERVED_TABLE_NAMES: ReadonlySet<string> = new Set([
  ...Object.values(PRISMA_TABLE_NAMES),
  ...Object.values(RELEASE_CANDIDATE_TABLE_NAMES),
]);

/** Where messages say the SQLite target keeps Prisma's own tables, and where the release candidates of Prisma 8 kept them. */
export const PRISMA_TABLES_LOCATIONS = {
  releaseCandidateLocation: `the tables \`${RELEASE_CANDIDATE_TABLE_NAMES.signaturesAndPolicies}\` and \`${RELEASE_CANDIDATE_TABLE_NAMES.ledger}\``,
  releaseCandidateSource: `the tables ${RELEASE_CANDIDATE_TABLE_NAMES.signaturesAndPolicies} and ${RELEASE_CANDIDATE_TABLE_NAMES.ledger}`,
  location: `\`${PRISMA_TABLE_NAMES.signatures}\`, \`${PRISMA_TABLE_NAMES.config}\` and \`${PRISMA_TABLE_NAMES.ledger}\``,
} as const;
