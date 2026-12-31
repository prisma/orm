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
] as const;

const keepsSubquery: SqlMiddleware = {
  name: 'reads the tree',
  familyId: 'sql',
  beforeEncode: async () => undefined,
};

/** Reads the writers of `url` ordered by the number of their books, without and with an ordered include. */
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

export function describeOrmOrderByCount(server: LiveServer, read: ReadWriters): void {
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
              const joined = sent.map((sql) => sql.startsWith('WITH `__prisma_counts_0` AS ('));
              return { rows, joined };
            } finally {
              spy.mockRestore();
            }
          };

          const joined = await readWith([]);
          const correlated = await readWith([keepsSubquery]);

          expect(joined.joined).toContain(true);
          expect(correlated.joined).toContain(false);
          expect(correlated.joined).not.toContain(true);
          expect(joined.rows).toEqual(correlated.rows);
          expect(joined.rows.every((rows) => Array.isArray(rows) && rows.length > 0)).toBe(true);
        });
      },
      timeouts.databaseOperation,
    );
  });
}
