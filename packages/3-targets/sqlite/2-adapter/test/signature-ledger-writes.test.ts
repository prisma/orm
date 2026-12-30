import { DatabaseSync } from 'node:sqlite';
import type { SqlControlAdapter } from '@internal/family-sql/control-adapter';
import {
  type DatabasePolicies,
  DEFAULT_DATABASE_POLICIES,
} from '@internal/framework-components/control';
import { createSqliteBuiltinCodecLookup } from '@internal/target-sqlite/codecs';
import { describe, expect, it } from 'vitest';
import { PRISMA_TABLES_SQL } from './helpers/prisma-tables';
import { createTestSqliteControlAdapter } from './helpers/test-control-adapter';

const MIGRATE_ONLY: DatabasePolicies = {
  change: ['migrate'],
  dataProtection: {
    dataLoss: 'data-loss-forbidden',
    accessWidening: 'access-widening-forbidden',
  },
};

interface CapturedCall {
  readonly sql: string;
  readonly params: readonly unknown[];
}

function createCapturingDriver(rows: Record<string, unknown>[] = []) {
  const calls: CapturedCall[] = [];
  return {
    familyId: 'sql' as const,
    targetId: 'sqlite' as const,
    async query<Row = Record<string, unknown>>(sql: string, params?: readonly unknown[]) {
      calls.push({ sql, params: params ?? [] });
      return { rows: rows as Row[] };
    },
    async close() {},
    calls,
  };
}

function createMemoryDriver() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  return {
    familyId: 'sql' as const,
    targetId: 'sqlite' as const,
    async query<Row = Record<string, unknown>>(sql: string, params?: readonly unknown[]) {
      const stmt = db.prepare(sql);
      const rows = stmt.all(...((params ?? []) as Array<string | number | null>)) as Row[];
      return { rows };
    },
    async close() {
      db.close();
    },
    db,
  };
}

describe('SqliteControlAdapter signature/ledger write lowering', () => {
  const adapter = createTestSqliteControlAdapter(createSqliteBuiltinCodecLookup());

  it('insertSignature lowers to a plain insert with DB-side signed_at', async () => {
    const driver = createCapturingDriver([{ name: 'prisma_signatures' }]);
    await adapter.insertSignature(driver, 'app', {
      storageHash: 'core',
      profileHash: 'prof',
    });

    const { sql, params } = driver.calls.at(-1)!;
    expect(sql).toBe(
      'INSERT INTO "prisma_signatures" ("space", "core_hash", "profile_hash", "invariants", "signed_at") ' +
        "VALUES (?1, ?2, ?3, ?4, strftime('%Y-%m-%dT%H:%M:%fZ','now'))",
    );
    expect(sql).not.toContain('ON CONFLICT');
    expect(params[0]).toBe('app');
    expect(params[1]).toBe('core');
    expect(params[2]).toBe('prof');
  });

  it('initSignature lowers to an upsert keyed on space with DB-side signed_at', async () => {
    const driver = createCapturingDriver();
    await adapter.initSignature(driver, 'app', {
      storageHash: 'core',
      profileHash: 'prof',
      invariants: ['inv-a', 'inv-b'],
    });

    const { sql, params } = driver.calls[0]!;
    expect(sql).toBe(
      'INSERT INTO "prisma_signatures" ("space", "core_hash", "profile_hash", "invariants", "signed_at") ' +
        "VALUES (?1, ?2, ?3, ?4, strftime('%Y-%m-%dT%H:%M:%fZ','now')) " +
        'ON CONFLICT ("space") DO UPDATE SET "core_hash" = excluded."core_hash", ' +
        '"profile_hash" = excluded."profile_hash", ' +
        "\"signed_at\" = strftime('%Y-%m-%dT%H:%M:%fZ','now'), " +
        '"invariants" = excluded."invariants"',
    );
    expect(params).toEqual(['app', 'core', 'prof', '["inv-a","inv-b"]']);
  });

  it('updateSignature reads the current invariants and writes the deduped union (no overwrite)', async () => {
    // The capturing driver returns this row for the internal readSignature probe
    // and select; SQLite stores invariants as JSON TEXT, so it arrives as a
    // string and is decoded before the merge.
    const driver = createCapturingDriver([
      { core_hash: 'from', profile_hash: 'prof', invariants: '["inv-a","inv-b"]' },
    ]);
    const matched = await adapter.updateSignature(driver, 'app', 'from', {
      storageHash: 'to',
      profileHash: 'prof',
      invariants: ['inv-b', 'inv-c'],
    });

    const update = driver.calls.at(-1)!;
    expect(update.sql).toBe(
      'UPDATE "prisma_signatures" SET "core_hash" = ?1, "profile_hash" = ?2, ' +
        '"signed_at" = strftime(\'%Y-%m-%dT%H:%M:%fZ\',\'now\'), "invariants" = ?3 ' +
        'WHERE ("prisma_signatures"."space" = ?4 AND "prisma_signatures"."core_hash" = ?5) ' +
        'RETURNING "space"',
    );
    // union({a,b}, {b,c}) deduped + sorted, JSON-encoded — not the incoming set verbatim.
    expect(update.params).toEqual(['to', 'prof', '["inv-a","inv-b","inv-c"]', 'app', 'from']);
    expect(matched).toBe(true);
  });

  it('updateSignature omits the invariants assignment when none are supplied', async () => {
    const driver = createCapturingDriver([]);
    const matched = await adapter.updateSignature(driver, 'app', 'from', {
      storageHash: 'to',
      profileHash: 'prof',
    });

    const { sql, params } = driver.calls[0]!;
    expect(sql).toBe(
      'UPDATE "prisma_signatures" SET "core_hash" = ?1, "profile_hash" = ?2, ' +
        "\"signed_at\" = strftime('%Y-%m-%dT%H:%M:%fZ','now') " +
        'WHERE ("prisma_signatures"."space" = ?3 AND "prisma_signatures"."core_hash" = ?4) ' +
        'RETURNING "space"',
    );
    expect(params).toEqual(['to', 'prof', 'app', 'from']);
    expect(matched).toBe(false);
  });

  it('writeLedgerEntry lowers to an INSERT with JSON-as-TEXT operations', async () => {
    const driver = createCapturingDriver();
    await adapter.writeLedgerEntry(driver, 'app', {
      edgeId: 'edge-1',
      from: 'from',
      to: 'to',
      migrationName: '001_init',
      migrationHash: 'mig',
      operations: [{ id: 'op-1' }],
    });

    const { sql, params } = driver.calls[0]!;
    expect(sql).toBe(
      'INSERT INTO "prisma_ledger" ("space", "migration_name", "migration_hash", ' +
        '"origin_core_hash", "destination_core_hash", "operations") VALUES (?1, ?2, ?3, ?4, ?5, ?6)',
    );
    expect(params).toEqual(['app', '001_init', 'mig', 'from', 'to', '[{"id":"op-1"}]']);
  });
});

describe('SqliteControlAdapter signature/ledger writes (end-to-end)', () => {
  const adapter: SqlControlAdapter<'sqlite'> = createTestSqliteControlAdapter(
    createSqliteBuiltinCodecLookup(),
  );

  async function withDb(fn: (driver: ReturnType<typeof createMemoryDriver>) => Promise<void>) {
    const driver = createMemoryDriver();
    driver.db.exec(PRISMA_TABLES_SQL);
    try {
      await fn(driver);
    } finally {
      await driver.close();
    }
  }

  it('initSignature stamps a readable signature row, idempotently', async () => {
    await withDb(async (driver) => {
      await adapter.initSignature(driver, 'app', {
        storageHash: 'core',
        profileHash: 'prof',
        invariants: ['inv-a', 'inv-b'],
      });

      let signature = await adapter.readSignature(driver, 'app');
      expect(signature!.storageHash).toBe('core');
      expect(signature!.invariants).toEqual(['inv-a', 'inv-b']);

      await adapter.initSignature(driver, 'app', {
        storageHash: 'core2',
        profileHash: 'prof2',
        invariants: ['inv-x'],
      });
      const all = await adapter.readAllSignatures(driver);
      expect(all.size).toBe(1);
      signature = await adapter.readSignature(driver, 'app');
      expect(signature!.storageHash).toBe('core2');
      expect(signature!.invariants).toEqual(['inv-x']);
    });
  });

  it('initSignature records databasePolicies in prisma_config, and later writes without them leave them', async () => {
    await withDb(async (driver) => {
      await adapter.initSignature(driver, 'app', {
        storageHash: 'core',
        profileHash: 'prof',
        databasePolicies: MIGRATE_ONLY,
      });
      expect((await adapter.readDatabaseConfig(driver)).policies).toEqual(MIGRATE_ONLY);

      await adapter.initSignature(driver, 'app', { storageHash: 'core2', profileHash: 'prof' });
      await adapter.updateSignature(driver, 'app', 'core2', {
        storageHash: 'core3',
        profileHash: 'prof',
        invariants: ['inv-a'],
      });

      const signature = await adapter.readSignature(driver, 'app');
      expect({
        storageHash: signature!.storageHash,
        policies: (await adapter.readDatabaseConfig(driver)).policies,
      }).toEqual({ storageHash: 'core3', policies: MIGRATE_ONLY });
    });
  });

  it('updateSignature replaces the recorded policies when given new ones', async () => {
    await withDb(async (driver) => {
      await adapter.initSignature(driver, 'app', {
        storageHash: 'core',
        profileHash: 'prof',
        databasePolicies: MIGRATE_ONLY,
      });

      await adapter.updateSignature(driver, 'app', 'core', {
        storageHash: 'next',
        profileHash: 'prof',
        databasePolicies: DEFAULT_DATABASE_POLICIES,
      });

      expect((await adapter.readDatabaseConfig(driver)).policies).toEqual(
        DEFAULT_DATABASE_POLICIES,
      );
    });
  });

  it('updateSignature advances on a matching expectedFrom and refuses a stale one', async () => {
    await withDb(async (driver) => {
      await adapter.initSignature(driver, 'app', {
        storageHash: 'core',
        profileHash: 'prof',
      });

      const stale = await adapter.updateSignature(driver, 'app', 'wrong', {
        storageHash: 'next',
        profileHash: 'prof2',
      });
      expect(stale).toBe(false);
      expect((await adapter.readSignature(driver, 'app'))!.storageHash).toBe('core');

      const matched = await adapter.updateSignature(driver, 'app', 'core', {
        storageHash: 'next',
        profileHash: 'prof2',
        invariants: ['inv-1'],
      });
      expect(matched).toBe(true);
      const signature = await adapter.readSignature(driver, 'app');
      expect(signature!.storageHash).toBe('next');
      expect(signature!.invariants).toEqual(['inv-1']);
    });
  });

  it('deleteSignature deletes a row only while it holds the hash given', async () => {
    await withDb(async (driver) => {
      await adapter.initSignature(driver, 'pgvector', { storageHash: 'core', profileHash: 'prof' });
      await adapter.initSignature(driver, 'app', { storageHash: 'app-core', profileHash: 'prof' });

      const stale = await adapter.deleteSignature(driver, 'pgvector', 'other');
      const matched = await adapter.deleteSignature(driver, 'pgvector', 'core');
      const absent = await adapter.deleteSignature(driver, 'pgvector', 'core');

      expect({
        stale,
        matched,
        absent,
        left: [...(await adapter.readAllSignatures(driver)).keys()],
      }).toEqual({ stale: false, matched: true, absent: false, left: ['app'] });
    });
  });

  it('updateSignature accumulate-dedupes invariants across advances instead of overwriting', async () => {
    await withDb(async (driver) => {
      await adapter.initSignature(driver, 'app', {
        storageHash: 'core',
        profileHash: 'prof',
        invariants: ['inv-b', 'inv-a'],
      });

      const matched = await adapter.updateSignature(driver, 'app', 'core', {
        storageHash: 'next',
        profileHash: 'prof2',
        invariants: ['inv-c', 'inv-a'],
      });
      expect(matched).toBe(true);

      // Union of the seeded {a,b} and the incoming {a,c}, deduped + sorted.
      // An overwrite would leave only the incoming ['inv-a','inv-c'].
      const signature = await adapter.readSignature(driver, 'app');
      expect(signature!.invariants).toEqual(['inv-a', 'inv-b', 'inv-c']);
    });
  });

  it('writeLedgerEntry appends a readable ledger row', async () => {
    await withDb(async (driver) => {
      await adapter.writeLedgerEntry(driver, 'app', {
        edgeId: 'edge-1',
        from: 'from',
        to: 'to',
        migrationName: '001_init',
        migrationHash: 'mig',
        operations: [{ id: 'op-1' }, { id: 'op-2' }],
      });

      const ledger = await adapter.readLedger(driver, 'app');
      expect(ledger).toHaveLength(1);
      expect(ledger[0]!.migrationName).toBe('001_init');
      expect(ledger[0]!.from).toBe('from');
      expect(ledger[0]!.to).toBe('to');
      expect(ledger[0]!.operationCount).toBe(2);
    });
  });
});
