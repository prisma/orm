/** The schema the Postgres target keeps Prisma's own tables in, which the first migration of the `_prisma` contract space creates. */
export const PRISMA_TABLES_SCHEMA = 'prisma';

/** The schema the release candidates of Prisma 8 kept Prisma's own tables in, which the first migration of the `_prisma` contract space renames to {@link PRISMA_TABLES_SCHEMA}. */
export const RELEASE_CANDIDATE_PRISMA_TABLES_SCHEMA = 'prisma_contract';

/** The schema names that hold Prisma's own tables, now or on a release candidate, and none of a project's objects. */
export const PRISMA_TABLE_SCHEMAS: ReadonlySet<string> = new Set([
  PRISMA_TABLES_SCHEMA,
  RELEASE_CANDIDATE_PRISMA_TABLES_SCHEMA,
]);

/** The table the release candidates of Prisma 8 kept each space's signature and the database's policies in, which the first migration of the `_prisma` contract space moves into `signatures` and `config`. */
export const RELEASE_CANDIDATE_MARKER_TABLE = 'marker';

export const PRISMA_TABLE_NAMES = {
  signatures: 'signatures',
  config: 'config',
  ledger: 'ledger',
  contract: 'contract',
} as const;

export type PrismaTableName = (typeof PRISMA_TABLE_NAMES)[keyof typeof PRISMA_TABLE_NAMES];

/** A table as SQL names it, `"<schema>"."<table>"`. */
export function qualifiedPrismaTable(
  table: PrismaTableName | typeof RELEASE_CANDIDATE_MARKER_TABLE,
  schema: string = PRISMA_TABLES_SCHEMA,
): string {
  return `"${schema}"."${table}"`;
}

/** A table as Prisma's messages name it, `<schema>.<table>`. */
export function prismaTableLocation(table: PrismaTableName): string {
  return `${PRISMA_TABLES_SCHEMA}.${table}`;
}

/** Where messages say the Postgres target keeps Prisma's own tables, and where the release candidates of Prisma 8 kept them. */
export const PRISMA_TABLES_LOCATIONS = {
  releaseCandidateLocation: `the schema \`${RELEASE_CANDIDATE_PRISMA_TABLES_SCHEMA}\``,
  location: `the schema \`${PRISMA_TABLES_SCHEMA}\``,
} as const;
