/** The oldest MySQL version Prisma 8 supports. */
export const MYSQL_MIN_SERVER_VERSION = '8.4';

/** The newest MySQL version Prisma 8 supports. */
export const MYSQL_NEWEST_VERSION = '8.4';

/** A MySQL version Prisma 8 supports, as a key of the table of MySQL versions. */
export type MysqlVersion = typeof MYSQL_MIN_SERVER_VERSION | typeof MYSQL_NEWEST_VERSION;
