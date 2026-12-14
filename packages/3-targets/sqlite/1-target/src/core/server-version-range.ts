/** The oldest SQLite version Prisma 8 supports. */
export const SQLITE_MIN_VERSION = '3.38';

/** The newest SQLite version Prisma 8 supports. */
export const SQLITE_NEWEST_VERSION = '3.38';

/** A SQLite version Prisma 8 supports, as a key of the table of SQLite versions. */
export type SqliteVersion = typeof SQLITE_MIN_VERSION | typeof SQLITE_NEWEST_VERSION;
