/** The oldest MariaDB version Prisma 8 supports. */
export const MARIADB_MIN_SERVER_VERSION = '10.11';

/** The newest MariaDB version Prisma 8 supports. */
export const MARIADB_NEWEST_VERSION = '10.11';

/** A MariaDB version Prisma 8 supports, as a key of the table of MariaDB versions. */
export type MariadbVersion = typeof MARIADB_MIN_SERVER_VERSION | typeof MARIADB_NEWEST_VERSION;
