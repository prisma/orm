import {
  faultsOfResultEnd,
  resultEndCases,
  type StreamedStatement,
  timeouts,
} from '@repo/test-utils';
import { withMysqlDatabase } from '@repo/test-utils/mysql-database';
import { describe, expect, it } from 'vitest';
import { driverServers } from './live-servers';

const SMALL = 4;
const LARGE = 60000;

const numbers = (count: number) =>
  count === SMALL
    ? '(SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4) AS s'
    : `(WITH RECURSIVE r(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM r WHERE i < 299) SELECT a.i * 300 + b.i + 1 AS n FROM r AS a, r AS b HAVING n <= ${count}) AS s`;

const read = (rows: number): StreamedStatement => ({
  sql: `SELECT s.n, REPEAT('x', 200) AS pad FROM ${numbers(rows)}`,
  rows,
  arrivesAtOnce: rows === SMALL,
  writes: false,
});

/** Its last row makes a subquery return two rows. */
const failingRead = (rows: number): StreamedStatement => ({
  sql: `SELECT s.n, REPEAT('x', 200) AS pad, (SELECT d.k FROM (SELECT 1 AS k UNION ALL SELECT ${rows}) AS d WHERE d.k <= s.n) AS one FROM ${numbers(rows)}`,
  rows,
  arrivesAtOnce: rows === SMALL,
  writes: false,
  failsLateWith: '21000',
});

const write = (rows: number): StreamedStatement => ({
  sql: `INSERT INTO target SELECT seq, REPEAT('x', 200) FROM seq_1_to_${rows} RETURNING n, pad`,
  rows,
  arrivesAtOnce: rows === SMALL,
  writes: true,
});

/** Its last row breaks the primary key. */
const failingWrite = (rows: number): StreamedStatement => ({
  sql: `INSERT INTO target SELECT IF(seq = ${rows}, 1, seq), REPEAT('x', 200) FROM seq_1_to_${rows} RETURNING n, pad`,
  rows,
  arrivesAtOnce: rows === SMALL,
  writes: true,
  failsLateWith: '23505',
});

for (const server of driverServers) {
  const statements: Record<string, StreamedStatement> = {
    'a small read': read(SMALL),
    'a large read': read(LARGE),
    'a small read that fails late': failingRead(SMALL),
    'a large read that fails late': failingRead(LARGE),
    ...(server.displayName === 'MariaDB'
      ? {
          'a small write': write(SMALL),
          'a large write': write(LARGE),
          'a small write that fails late': failingWrite(SMALL),
          'a large write that fails late': failingWrite(LARGE),
        }
      : {}),
  };

  describe(`${server.displayName}: a streamed result keeps its promises`, {
    timeout: 4 * timeouts.databaseOperation,
  }, () => {
    it.each(resultEndCases(statements))('%s', async (_, each) => {
      await withMysqlDatabase(async ({ url }) => {
        const driver = server.runtime.create({ stream: true, poolOptions: { max: 1 } });
        await driver.connect({ kind: 'url', url });
        await driver.execute({ sql: 'CREATE TABLE target (n INT PRIMARY KEY, pad TEXT)' });
        await driver.execute({ sql: 'CREATE TABLE marker (n INT)' });
        expect(await faultsOfResultEnd(driver, each)).toEqual([]);
        await driver.close();
      }, server.urlVariable);
    });
  });
}
