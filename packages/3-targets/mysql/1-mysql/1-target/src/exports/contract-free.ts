export { createTable } from '../contract-free/ddl';
export { prismaTableExists } from '../core/prisma-table-exists';
export {
  isReservedTableName,
  PRISMA_SPACE_SIGNATURE_COLUMNS,
  PRISMA_TABLE_NAMES,
  PRISMA_TABLES_LOCATIONS,
  type PrismaTableName,
  RELEASE_CANDIDATE_TABLE_NAMES,
} from '../core/prisma-tables';
export {
  errorUnfinishedMove,
  releaseCandidateTablesNamed,
  type UnfinishedMove,
  type UnfinishedMoveQuery,
  unfinishedMove,
} from '../core/unfinished-move';
