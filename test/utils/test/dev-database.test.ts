import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import {
  createDevDatabase,
  getPrismaDevVersion,
  loadOrCreatePgDataSnapshot,
  timeouts,
  withClient,
} from '../src/exports/index';

describe('createDevDatabase', () => {
  it(
    'keeps idle connections at least as long as the Postgres driver pool does',
    async () => {
      const database = await createDevDatabase();
      try {
        expect(database.databaseIdleTimeoutMillis).toBeGreaterThanOrEqual(30_000);
      } finally {
        await database.close();
      }
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'starts no worker thread while the database takes writes',
    async () => {
      let workersStarted = 0;
      const recordWorker = () => {
        workersStarted += 1;
      };
      process.on('worker', recordWorker);
      try {
        const database = await createDevDatabase();
        try {
          await withClient(database.connectionString, async (client) => {
            await client.query('create table payloads (body jsonb)');
            for (let i = 0; i < 10; i++) {
              await client.query('insert into payloads values ($1::jsonb)', [{ i }]);
            }
          });
          await sleep(1000);
        } finally {
          await database.close();
        }
      } finally {
        process.off('worker', recordWorker);
      }
      expect(workersStarted).toBe(0);
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'supports extensions: none while keeping pg_stat_statements available',
    async () => {
      const database = await createDevDatabase({ extensions: 'none' });
      try {
        await withClient(database.connectionString, async (client) => {
          const res = await client.query<{ name: string }>(
            "select name from pg_available_extensions where name in ('pg_stat_statements', 'vector')",
          );
          expect(res.rows.map((row) => row.name)).toEqual(['pg_stat_statements']);
        });
      } finally {
        await database.close();
      }
    },
    timeouts.spinUpPpgDev,
  );

  it(
    'caches and restores a PGDATA snapshot across boots',
    async () => {
      const cacheKey = `dev-database-test-${randomUUID()}`;
      let populateCalls = 0;
      const populate = async (connectionString: string) => {
        populateCalls += 1;
        await withClient(connectionString, async (client) => {
          await client.query('create table snap_items (id int primary key, label text not null)');
          await client.query("insert into snap_items values (1, 'from-snapshot')");
        });
      };

      const first = await loadOrCreatePgDataSnapshot(cacheKey, { extensions: 'none' }, populate);
      const second = await loadOrCreatePgDataSnapshot(cacheKey, { extensions: 'none' }, populate);
      expect(populateCalls).toBe(1);
      expect(second.byteLength).toBe(first.byteLength);
      expect(getPrismaDevVersion()).toMatch(/^\d+\.\d+\.\d+/);

      const database = await createDevDatabase({ extensions: 'none', loadDataDir: second });
      try {
        await withClient(database.connectionString, async (client) => {
          const res = await client.query<{ id: number; label: string }>(
            'select id, label from snap_items',
          );
          expect(res.rows).toEqual([{ id: 1, label: 'from-snapshot' }]);
        });
      } finally {
        await database.close();
      }
    },
    timeouts.spinUpPpgDev,
  );
});
