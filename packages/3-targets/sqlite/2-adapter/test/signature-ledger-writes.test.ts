import { DatabaseSync } from 'node:sqlite';
import type { SqlControlAdapter } from '@internal/family-sql/control-adapter';
import {
  type DatabasePolicies,
  DEFAULT_DATABASE_POLICIES,
} from '@internal/framework-components/control';
import { createSqliteBuiltinCodecLookup } from '@internal/target-sqlite/codecs';
import { describe, expect, it } from 'vitest';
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
  };
}

describe('SqliteControlAdapter signature/ledger write lowering', () => {
  const adapter = createTestSqliteControlAdapter(createSqliteBuiltinCodecLookup());

  it('insertSignature lowers to a plain insert with DB-side updated_at', async () => {
    const driver = createCapturingDriver();
    await adapter.insertSignature(driver, 'app', {
      storageHash: 'core',
      profileHash: 'prof',
    });

    const { sql, params } = driver.calls[0]!;
    expect(sql).toBe(
      'INSERT INTO "_prisma_marker" ("space", "core_hash", "profile_hash", "contract_json", ' +
        '"canonical_version", "updated_at", "app_tag", "meta", "invariants") ' +
        "VALUES (?1, ?2, ?3, ?4, ?5, strftime('%Y-%m-%dT%H:%M:%fZ','now'), ?6, ?7, ?8)",
    );
    expect(sql).not.toContain('ON CONFLICT');
    expect(params[0]).toBe('app');
    expect(params[1]).toBe('core');
    expect(params[2]).toBe('prof');
  });

  it('initSignature lowers to an upsert keyed on space with DB-side updated_at', async () => {
    const driver = createCapturingDriver();
    await adapter.initSignature(driver, 'app', {
      storageHash: 'core',
      profileHash: 'prof',
      invariants: ['inv-a', 'inv-b'],
    });

    const { sql, params } = driver.calls[0]!;
    expect(sql).toBe(
      'INSERT INTO "_prisma_marker" ("space", "core_hash", "profile_hash", "contract_json", ' +
        '"canonical_version", "updated_at", "app_tag", "meta", "invariants") ' +
        "VALUES (?1, ?2, ?3, ?4, ?5, strftime('%Y-%m-%dT%H:%M:%fZ','now'), ?6, ?7, ?8) " +
        'ON CONFLICT ("space") DO UPDATE SET "core_hash" = excluded."core_hash", ' +
        '"profile_hash" = excluded."profile_hash", "contract_json" = excluded."contract_json", ' +
        '"canonical_version" = excluded."canonical_version", ' +
        '"updated_at" = strftime(\'%Y-%m-%dT%H:%M:%fZ\',\'now\'), "app_tag" = excluded."app_tag", ' +
        '"invariants" = excluded."invariants"',
    );
    expect(params[0]).toBe('app');
    expect(params[1]).toBe('core');
    expect(params[2]).toBe('prof');
    expect(params[7]).toBe('["inv-a","inv-b"]');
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
      'UPDATE "_prisma_marker" SET "core_hash" = ?1, "profile_hash" = ?2, ' +
        '"updated_at" = strftime(\'%Y-%m-%dT%H:%M:%fZ\',\'now\'), "invariants" = ?3 ' +
        'WHERE ("_prisma_marker"."space" = ?4 AND "_prisma_marker"."core_hash" = ?5) ' +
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
      'UPDATE "_prisma_marker" SET "core_hash" = ?1, "profile_hash" = ?2, ' +
        "\"updated_at\" = strftime('%Y-%m-%dT%H:%M:%fZ','now') " +
        'WHERE ("_prisma_marker"."space" = ?3 AND "_prisma_marker"."core_hash" = ?4) ' +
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
      'INSERT INTO "_prisma_ledger" ("space", "migration_name", "migration_hash", ' +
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
    for (const ddl of adapter.bootstrapControlTableQueries()) {
      const lowered = await adapter.lowerToExecuteRequest(ddl, { contract: undefined });
      await driver.query(lowered.sql);
    }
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
      expect(signature!.contractJson).toBeNull();
      expect(signature!.meta).toEqual({});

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

  it('initSignature records databasePolicies, and later writes without them leave meta', async () => {
    await withDb(async (driver) => {
      await adapter.initSignature(driver, 'app', {
        storageHash: 'core',
        profileHash: 'prof',
        databasePolicies: MIGRATE_ONLY,
      });
      expect((await adapter.readSignature(driver, 'app'))!.meta).toEqual({
        policies: MIGRATE_ONLY,
      });

      await adapter.initSignature(driver, 'app', { storageHash: 'core2', profileHash: 'prof' });
      await adapter.updateSignature(driver, 'app', 'core2', {
        storageHash: 'core3',
        profileHash: 'prof',
        invariants: ['inv-a'],
      });

      const signature = await adapter.readSignature(driver, 'app');
      expect({ storageHash: signature!.storageHash, meta: signature!.meta }).toEqual({
        storageHash: 'core3',
        meta: { policies: MIGRATE_ONLY },
      });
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

      expect((await adapter.readSignature(driver, 'app'))!.meta).toEqual({
        policies: DEFAULT_DATABASE_POLICIES,
      });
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
