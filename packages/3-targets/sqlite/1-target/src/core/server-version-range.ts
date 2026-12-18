const newestSqliteVersion = '3.39' as const;

/** The SQLite versions that have their own row in the table of SQLite versions, oldest first. A newer SQLite is supported and reads with the newest row. */
const sqliteVersions = ['3.38', newestSqliteVersion] as const;

/** A SQLite version that has its own row in the table of SQLite versions. */
export type SqliteVersion = (typeof sqliteVersions)[number];

/** The oldest SQLite version Prisma 8 supports. */
export const SQLITE_MIN_VERSION = sqliteVersions[0];

/** The newest SQLite version with its own row in the table of SQLite versions. */
export const SQLITE_NEWEST_VERSION = newestSqliteVersion;
