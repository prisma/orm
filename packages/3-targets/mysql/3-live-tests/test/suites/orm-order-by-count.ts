import type { SqlExecuteRequest, SqlQueryable } from '@internal/sql-relational-core/ast';
import type { SqlMiddleware } from '@internal/sql-runtime';
import { timeouts } from '@repo/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { withSeededDatabase } from '../live-database';
import type { LiveServer } from '../live-server';

const numbers = (count: number) =>
  `WITH RECURSIVE g (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM g WHERE i < ${count})`;

const database = [
  'CREATE TABLE `Writer` (`id` int NOT NULL, `name` varchar(191) NOT NULL, PRIMARY KEY (`id`))',
  'CREATE TABLE `Book` (`id` int NOT NULL, `writerId` int NOT NULL, `pages` int NOT NULL, PRIMARY KEY (`id`))',
  `INSERT INTO \`Writer\` ${numbers(12)} SELECT i, CONCAT('writer ', i) FROM g`,
  `INSERT INTO \`Book\` ${numbers(50)} SELECT i, 1 + (i * i) % 11, i % 7 FROM g`,
  'CREATE TABLE `Review` (`id` int NOT NULL, `bookId` int NOT NULL, PRIMARY KEY (`id`))',
  `INSERT INTO \`Review\` ${numbers(80)} SELECT i, 1 + (i * i) % 50 FROM g`,
  // The relation tells `a` from `A`, but a grouping by the column of `Use` doesn't.
  'CREATE TABLE `Genre` (`code` varchar(191) COLLATE utf8mb4_bin NOT NULL, PRIMARY KEY (`code`))',
  'CREATE TABLE `Use` (`id` int NOT NULL, `genre` varchar(191) COLLATE utf8mb4_general_ci NOT NULL, PRIMARY KEY (`id`))',
  "INSERT INTO `Genre` VALUES ('a'), ('A'), ('b')",
  "INSERT INTO `Use` VALUES (1, 'a'), (2, 'A'), (3, 'A'), (4, 'b'), (5, 'b'), (6, 'b')",
] as const;

const keepsSubquery: SqlMiddleware = {
  name: 'reads the tree',
  familyId: 'sql',
  beforeEncode: async () => undefined,
};

/** Reads from `url`: writers by the number of their books, without and with an ordered include; genres by the number of their uses; and writers whose included books are ordered by the number of their reviews. */
export type ReadWriters = (
  url: string,
  middleware: SqlMiddleware[],
) => Promise<ReadonlyArray<unknown>>;

/** Records in `sent` the SQL of every query that a driver of `server` sends until the returned spy is restored. */
function recordQueries(server: LiveServer, sent: string[]) {
  const create = server.runtimeDriver.create.bind(server.runtimeDriver);
  const record = (queryable: SqlQueryable) => {
    for (const method of ['query', 'queryAll'] as const) {
      const send = queryable[method]?.bind(queryable);
      if (send === undefined) continue;
      Object.defineProperty(queryable, method, {
        value: (request: SqlExecuteRequest) => {
          sent.push(request.sql);
          return send(request);
        },
      });
    }
  };
  return vi.spyOn(server.runtimeDriver, 'create').mockImplementation((...args) => {
    const driver = create(...args);
    const acquire = driver.acquireConnection.bind(driver);
    record(driver);
    vi.spyOn(driver, 'acquireConnection').mockImplementation(async () => {
      const connection = await acquire();
      record(connection);
      return connection;
    });
    return driver;
  });
}

/** `joinedStatements` is 4 where an include is a statement of its own, and 3 where it is part of the statement of the writers. */
export function describeOrmOrderByCount(
  server: LiveServer,
  joinedStatements: 3 | 4,
  read: ReadWriters,
): void {
  describe(`${server.displayName} order by a count of rows that no index finds`, () => {
    it(
      'gives the rows that a count for each row gives',
      async () => {
        await withSeededDatabase(server, database, async (url) => {
          const readWith = async (middleware: SqlMiddleware[]) => {
            const sent: string[] = [];
            const spy = recordQueries(server, sent);
            try {
              const rows = await read(url, middleware);
              const joined = sent.filter((sql) =>
                sql.startsWith('WITH `__prisma_counts_0` AS ('),
              ).length;
              return { rows, joined };
            } finally {
              spy.mockRestore();
            }
          };

          const joined = await readWith([]);
          const correlated = await readWith([keepsSubquery]);

          expect(joined.joined).toBe(joinedStatements);
          expect(correlated.joined).toBe(0);
          expect(joined.rows).toEqual(correlated.rows);
          expect(joined.rows.every((rows) => Array.isArray(rows) && rows.length > 0)).toBe(true);
          expect(joined.rows[2]).toEqual([{ code: 'b' }, { code: 'A' }, { code: 'a' }]);
        });
      },
      timeouts.databaseOperation,
    );
  });
}
