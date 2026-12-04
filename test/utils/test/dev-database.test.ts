import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import {
  buildExternalMongoUri,
  buildExternalPostgresDatabaseUrl,
  createDevDatabase,
  getPrismaDevVersion,
  isExternalMongoEnabled,
  isExternalPostgresEnabled,
  loadOrCreatePgDataSnapshot,
  timeouts,
  withClient,
} from '../src/exports/index';

describe('createDevDatabase', () => {
  it(
    'keeps idle connections at least as long as the Postgres driver pool does',
    async () => {
      const database = await createDevDatabase({ forcePglite: true });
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
        const database = await createDevDatabase({ forcePglite: true });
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
      const database = await createDevDatabase({ extensions: 'none', forcePglite: true });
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

      const database = await createDevDatabase({
        extensions: 'none',
        loadDataDir: second,
        forcePglite: true,
      });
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

  it('builds isolated database URLs for shared Postgres and Mongo containers', () => {
    expect(
      buildExternalPostgresDatabaseUrl(
        'postgres://postgres:postgres@localhost:5432/postgres?sslmode=disable',
        'pt_123_abc',
      ),
    ).toBe('postgres://postgres:postgres@127.0.0.1:5432/pt_123_abc?sslmode=disable');

    expect(
      buildExternalMongoUri(
        'mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true',
        'pt_1',
      ),
    ).toBe('mongodb://127.0.0.1:27017/pt_1?replicaSet=rs0&directConnection=true');

    expect(
      buildExternalMongoUri('mongodb://host1:27017,host2:27017/old_db?replicaSet=rs0', 'pt_multi'),
    ).toBe('mongodb://host1:27017,host2:27017/pt_multi?replicaSet=rs0');

    expect(buildExternalMongoUri('mongodb+srv://cluster.example.net', 'pt_srv')).toBe(
      'mongodb+srv://cluster.example.net/pt_srv',
    );

    expect(typeof isExternalPostgresEnabled()).toBe('boolean');
    expect(typeof isExternalMongoEnabled()).toBe('boolean');
  });
});
