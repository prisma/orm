/** A migration that changes only rows runs on SQLite, whose `dataTransform` takes no `invariantId`, once the id is added to the operation it returns. */

import { DatabaseSync } from 'node:sqlite';
import { join } from 'pathe';
import { describe, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import {
  dataChangeIsWrittenAgain,
  dataChangeProject,
  dataChangeRunsThroughARef,
  FILLED_EMAIL,
} from '../utils/data-change-journey';
import { sqlitePslConfigFixture, timeouts } from '../utils/journey-test-helpers';

withTempDir(({ createTempDir }) => {
  describe('a data-only migration on SQLite', () => {
    it.each([
      ['runs once a ref requires the invariantId its operation carries', dataChangeRunsThroughARef],
      ['is written again once a deploy has left its contract', dataChangeIsWrittenAgain],
    ] as const)(
      '%s',
      async (_name, journey) => {
        const testDir = createTempDir();
        const dbPath = join(testDir, 'journey.db');
        const query = async (sql: string) => {
          const db = new DatabaseSync(dbPath);
          try {
            return db.prepare(sql).all();
          } finally {
            db.close();
          }
        };

        await journey(dataChangeProject(testDir, sqlitePslConfigFixture, '{{DB_PATH}}', dbPath), {
          imports: 'dataTransform',
          operation: (invariant) => `({
              ...dataTransform({
                id: 'fill-values', label: 'Fill values', table: 'User', description: 'fill the emails',
                run: () => \`UPDATE "User" SET "email" = '${FILLED_EMAIL}'\`,
              }),
              ${invariant}
            })`,
          seed: async () => {
            await query(`INSERT INTO "User" ("id", "email") VALUES (1, 'old@example.com')`);
          },
          emails: async () => (await query('SELECT "email" FROM "User"')).map((r) => r['email']),
          recordedInvariants: async () =>
            JSON.parse(
              String(
                (await query(`SELECT invariants FROM prisma_signatures WHERE space = 'app'`))[0]?.[
                  'invariants'
                ],
              ),
            ),
        });
      },
      timeouts.spinUpPpgDev,
    );
  });
});
