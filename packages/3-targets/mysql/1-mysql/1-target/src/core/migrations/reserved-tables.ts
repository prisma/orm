import { type PrismaReservedNames, prismaReservedTables } from '@internal/family-sql/control';
import { PRISMA_TABLE_NAMES, RELEASE_CANDIDATE_TABLE_NAMES } from '../prisma-tables';

/** The tables Prisma keeps its own records in, or the release candidates of Prisma 8 kept them in, in any letter case. */
export const MYSQL_RESERVED_TABLES: PrismaReservedNames = prismaReservedTables({
  prismaTables: Object.values(PRISMA_TABLE_NAMES),
  releaseCandidateTables: Object.values(RELEASE_CANDIDATE_TABLE_NAMES),
  sameName: (left, right) => left.toLowerCase() === right.toLowerCase(),
  renameStatement: (name) => `RENAME TABLE \`${name}\` TO <new name>`,
  saysAnyLetterCase: true,
});
