import { type PrismaReservedNames, prismaReservedTables } from '@internal/family-sql/control';
import { PRISMA_TABLE_NAMES, RELEASE_CANDIDATE_TABLE_NAMES } from '../prisma-tables';
import { sqliteIdentifiersCollide } from './identifier-case';

/** The tables Prisma keeps its own records in, or the release candidates of Prisma 8 kept them in. SQLite compares table names without regard to the case of ASCII letters, and so does this. */
export const SQLITE_RESERVED_TABLES: PrismaReservedNames = prismaReservedTables({
  prismaTables: Object.values(PRISMA_TABLE_NAMES),
  releaseCandidateTables: Object.values(RELEASE_CANDIDATE_TABLE_NAMES),
  sameName: sqliteIdentifiersCollide,
  renameStatement: (name) => `ALTER TABLE "${name}" RENAME TO <new name>`,
  saysAnyLetterCase: false,
});
