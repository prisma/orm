import type { SqlControlDriverInstance } from '@internal/sql-contract/types';
import { timeouts } from '@repo/test-utils';
import { withMysqlDatabase } from '@repo/test-utils/mysql-database';
import { describe, expect, it } from 'vitest';
import type { LiveTargetId } from '#live-types';
import type { mysqlWithoutAKey } from '../fixtures/mysql/without-a-key';
import type { LiveServer } from '../live-server';

/** The models each server's test declares with its own contract builder. */
export type KeylessModels = ReturnType<typeof mysqlWithoutAKey>['orm'];

export interface KeylessDb {
  readonly orm: KeylessModels;
  close(): Promise<void>;
}

const columns =
  'code varchar(191), at datetime(3), day date, amount decimal(30,2), big bigint, token varbinary(8), precise datetime(6), document json';

/** `ref` and `entry` hold values that are equal to the server and not in JavaScript (`Ada` and `ada`), and values a double would round. */
const statements = [
  `CREATE TABLE ref (id int NOT NULL PRIMARY KEY, ${columns}, KEY (code)) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_general_ci`,
  `CREATE TABLE entry (n int NOT NULL, ${columns}) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_general_ci`,
  `INSERT INTO ref VALUES
    (1, 'Ada', '2026-01-02 03:04:05.678', '2026-01-02', 9007199254740993.01, 9007199254740993, x'0102', '2026-01-02 03:04:05.678901', '{}'),
    (2, 'ada', '2026-01-02 03:04:05.679', '2026-01-03', 9007199254740992.01, 9007199254740992, x'0103', '2026-01-02 03:04:05.678', '{}'),
    (3, 'Bob', NULL, NULL, NULL, NULL, NULL, NULL, NULL)`,
  `INSERT INTO entry VALUES
    (1, 'Ada', '2026-01-02 03:04:05.678', '2026-01-02', 9007199254740993.01, 9007199254740993, x'0102', '2026-01-02 03:04:05.678901', '{}'),
    (2, 'ada', '2026-01-02 03:04:05.679', '2026-01-03', 9007199254740992.01, 9007199254740992, x'0103', '2026-01-02 03:04:05.678', '{}'),
    (3, 'BOB', NULL, NULL, NULL, NULL, NULL, NULL, NULL),
    (4, 'Ada', '2026-01-02 03:04:05.678', '2026-01-02', 9007199254740993.01, 9007199254740993, x'0102', '2026-01-02 03:04:05.678901', '{}')`,
] as const;

export function describeOrmIncludesWithoutAKey(
  server: LiveServer,
  connections: Readonly<Record<string, (url: string) => KeylessDb>>,
): void {
  describe.each(Object.entries(connections))(
    `${server.displayName} includes from a table without a key, in %s`,
    {
      timeout: timeouts.databaseOperation,
    },
    (loading, connect) => {
      async function using(
        run: (orm: KeylessModels, driver: SqlControlDriverInstance<LiveTargetId>) => Promise<void>,
      ): Promise<void> {
        await withMysqlDatabase(async ({ url }) => {
          const driver = await server.controlDriver.create(url);
          try {
            for (const sql of statements) await driver.query(sql);
            const db = connect(url);
            try {
              await run(db.orm, driver);
            } finally {
              await db.close();
            }
          } finally {
            await driver.close();
          }
        }, server.urlVariable);
      }

      it('compares text by the collation of the columns', () =>
        using(async ({ Entry }) => {
          const adas = [{ id: 1 }, { id: 2 }];
          expect(
            await Entry.select('n')
              .orderBy((entry) => entry.n.asc())
              .include('byCode', (refs) => refs.select('id').orderBy((ref) => ref.id.asc()))
              .all(),
          ).toEqual([
            { n: 1, byCode: adas },
            { n: 2, byCode: adas },
            { n: 3, byCode: [{ id: 3 }] },
            { n: 4, byCode: adas },
          ]);
        }));

      it('counts a limit and an aggregate for each row', () =>
        using(async ({ Entry }) => {
          expect(
            await Entry.select('n')
              .orderBy((entry) => entry.n.asc())
              .include('byCode', (refs) =>
                refs.combine({
                  last: refs
                    .select('id')
                    .orderBy((ref) => ref.id.desc())
                    .limit(1),
                  count: refs.count(),
                }),
              )
              .all(),
          ).toEqual([
            { n: 1, byCode: { last: [{ id: 2 }], count: 2 } },
            { n: 2, byCode: { last: [{ id: 2 }], count: 2 } },
            { n: 3, byCode: { last: [{ id: 3 }], count: 1 } },
            { n: 4, byCode: { last: [{ id: 2 }], count: 2 } },
          ]);
        }));

      it.each(['byAt', 'byDay', 'byAmount', 'byBig', 'byToken', 'byPrecise'] as const)(
        'matches the exact value of a column of another type: %s',
        (relation) =>
          using(async ({ Entry }) => {
            expect(
              await Entry.select('n')
                .orderBy((entry) => entry.n.asc())
                .include(relation, (refs) => refs.select('id'))
                .all(),
            ).toEqual([
              { n: 1, [relation]: [{ id: 1 }] },
              { n: 2, [relation]: [{ id: 2 }] },
              { n: 3, [relation]: [] },
              { n: 4, [relation]: [{ id: 1 }] },
            ]);
          }),
      );

      it('matches JSON in one query, and refuses it with one query per relation, because MySQL does not compare it with a value', () =>
        using(async ({ Entry }) => {
          const documents = Entry.select('n')
            .orderBy((entry) => entry.n.asc())
            .include('byDocument', (refs) => refs.select('id').orderBy((ref) => ref.id.asc()))
            .all();
          if (loading === 'one query') {
            const both = [{ id: 1 }, { id: 2 }];
            expect(await documents).toEqual([
              { n: 1, byDocument: both },
              { n: 2, byDocument: both },
              { n: 3, byDocument: [] },
              { n: 4, byDocument: both },
            ]);
          } else {
            await expect(documents).rejects.toMatchObject({
              code: 'ORM.ROW_IDENTITY_MISSING',
              fix: 'Add a primary key to the table, relate the models by a column of another type, or query the related model separately.',
              meta: { model: 'Entry', table: 'entry', include: 'byDocument', column: 'document' },
            });
          }
        }));

      it('reads more different values than one statement takes', () =>
        using(async ({ Entry }, driver) => {
          const codes = Array.from({ length: 401 }, (_, index) => 1000 + index);
          await driver.query(
            `INSERT INTO ref (id, code) VALUES ${codes.map((id) => `(${id}, 'c${id}')`).join(', ')}`,
          );
          await driver.query(
            `INSERT INTO entry (n, code) VALUES ${codes.map((id) => `(${id}, 'c${id}')`).join(', ')}`,
          );
          const rows = await Entry.select('n')
            .where((entry) => entry.n.gte(1000))
            .orderBy((entry) => entry.n.asc())
            .include('byCode', (refs) => refs.select('id'))
            .all();
          expect(rows).toEqual(codes.map((id) => ({ n: id, byCode: [{ id }] })));
        }));
    },
  );
}
