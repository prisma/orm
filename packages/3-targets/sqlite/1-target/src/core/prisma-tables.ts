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

/** Why a space cannot be applied or signed before Prisma's own tables exist, as the runner and the sign path say it. */
export const PRISMA_TABLES_MISSING_WHY = `The tables are created, or moved from the tables ${RELEASE_CANDIDATE_TABLE_NAMES.signaturesAndPolicies} and ${RELEASE_CANDIDATE_TABLE_NAMES.ledger} that the release candidates of Prisma 8 used, by applying the target's _prisma contract space, and nothing has applied it to this database. \`prisma db init\`, \`prisma db update\`, \`prisma db migrate\` and \`prisma db sign\` apply it before anything else; code that runs the migration runner or signs a database directly must apply it first: call bringPrismaSpaceUpToDate on the control client, or, without the control client, applyInstalledContractSpace from @prisma/orm-toolchain/migration-tools/spaces.`;

export function prismaTablesMissingSummary(missing: readonly PrismaTableName[]): string {
  const listed =
    missing.length > 1
      ? `${missing.slice(0, -1).join(', ')} and ${missing.at(-1)}`
      : (missing[0] ?? '');
  return `Prisma's own tables are missing from this database: ${listed} ${missing.length > 1 ? 'do' : 'does'} not exist.`;
}
