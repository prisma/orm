/** A migration that changes only rows runs on MySQL, which has no `dataTransform`, through `rawSql`. Fails when `MYSQL_URL` is not set; `docker compose up -d --wait mysql` starts the server. */

import { queryMysqlDatabase, withMysqlDatabase } from '@repo/test-utils/mysql-database';
import { describe, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import {
  dataChangeIsWrittenAgain,
  dataChangeProject,
  dataChangeRunsThroughARef,
  FILLED_EMAIL,
} from '../utils/data-change-journey';
import { mysqlPslConfigFixture, timeouts } from '../utils/journey-test-helpers';

withTempDir(({ createTempDir }) => {
  describe('a data-only migration on MySQL', () => {
    it.each([
      [
        'runs once a ref requires the invariantId its rawSql step carries',
        dataChangeRunsThroughARef,
      ],
      ['is written again once a deploy has left its contract', dataChangeIsWrittenAgain],
    ] as const)(
      '%s',
      (_name, journey) =>
        withMysqlDatabase(async ({ url }) => {
          const query = (sql: string) => queryMysqlDatabase(url, sql);

          await journey(
            dataChangeProject(createTempDir(), mysqlPslConfigFixture, '{{DB_URL}}', url),
            {
              imports: 'rawSql',
              operation: (invariant) => `rawSql({
                id: 'fill-values', label: 'Fill values', operationClass: 'data',
                ${invariant}
                target: { id: 'mysql' },
                precheck: [],
                execute: [{ description: 'fill the emails', sql: "UPDATE \`User\` SET \`email\` = '${FILLED_EMAIL}'" }],
                postcheck: [],
              })`,
              seed: async () => {
                await query("INSERT INTO `User` (`id`, `email`) VALUES (1, 'old@example.com')");
              },
              emails: async () =>
                (await query('SELECT `email` FROM `User`')).map((r) => r['email']),
              recordedInvariants: async () => {
                const [row] = await query(
                  "SELECT invariants FROM prisma_signatures WHERE space = 'app'",
                );
                return JSON.parse(String(row?.['invariants']));
              },
            },
          );
        }),
      timeouts.spinUpPpgDev,
    );
  });
});
