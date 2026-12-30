import type { SqlControlAdapter } from '@internal/family-sql/control-adapter';
import {
  type DatabasePolicies,
  DEFAULT_DATABASE_POLICIES,
} from '@internal/framework-components/control';
import { createPostgresBuiltinCodecLookup } from '@internal/target-postgres/codec-registry';
import { createPostgresBuiltinDataTypeLookup } from '@internal/target-postgres/test';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestPostgresControlAdapter } from '../helpers/test-control-adapter';
import {
  createDriver,
  createTestDatabase,
  type PostgresControlDriver,
  resetDatabase,
  testTimeout,
} from './fixtures/runner-fixtures';

const adapter: SqlControlAdapter<'postgres'> = createTestPostgresControlAdapter(
  createPostgresBuiltinCodecLookup(),
  createPostgresBuiltinDataTypeLookup(),
);

const MIGRATE_ONLY: DatabasePolicies = {
  change: ['migrate'],
  dataProtection: {
    dataLoss: 'data-loss-forbidden',
    accessWidening: 'access-widening-forbidden',
  },
};

describe('PostgresControlAdapter signature, policies and ledger writes (end-to-end)', {
  concurrent: false,
}, () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  let driver: PostgresControlDriver | undefined;

  beforeAll(async () => {
    database = await createTestDatabase();
  }, testTimeout);

  afterAll(async () => {
    if (database) {
      await database.close();
    }
  }, testTimeout);

  beforeEach(async () => {
    driver = await createDriver(database.connectionString);
    await resetDatabase(driver);
  }, testTimeout);

  afterEach(async () => {
    if (driver) {
      await driver.close();
      driver = undefined;
    }
  }, testTimeout);

  it('initSignature stamps a readable signature row', { timeout: testTimeout }, async () => {
    await adapter.initSignature(driver!, 'app', {
      storageHash: 'core',
      profileHash: 'prof',
      invariants: ['inv-a', 'inv-b'],
    });

    expect(await adapter.readSignature(driver!, 'app')).toEqual({
      storageHash: 'core',
      profileHash: 'prof',
      updatedAt: expect.any(Date),
      invariants: ['inv-a', 'inv-b'],
    });
  });

  it('initSignature is idempotent — re-stamping overwrites in place', {
    timeout: testTimeout,
  }, async () => {
    await adapter.initSignature(driver!, 'app', {
      storageHash: 'core',
      profileHash: 'prof',
    });
    await adapter.initSignature(driver!, 'app', {
      storageHash: 'core2',
      profileHash: 'prof2',
      invariants: ['inv-x'],
    });

    const all = await adapter.readAllSignatures(driver!);
    expect([...all.keys()].sort()).toEqual(['_prisma', 'app']);
    const signature = all.get('app')!;
    expect(signature.storageHash).toBe('core2');
    expect(signature.invariants).toEqual(['inv-x']);
  });

  it('updateSignature advances on a matching expectedFrom and writes invariants', {
    timeout: testTimeout,
  }, async () => {
    await adapter.initSignature(driver!, 'app', {
      storageHash: 'core',
      profileHash: 'prof',
    });

    const matched = await adapter.updateSignature(driver!, 'app', 'core', {
      storageHash: 'next',
      profileHash: 'prof2',
      invariants: ['inv-1'],
    });

    expect(matched).toBe(true);
    const signature = await adapter.readSignature(driver!, 'app');
    expect(signature!.storageHash).toBe('next');
    expect(signature!.invariants).toEqual(['inv-1']);
  });

  it('updateSignature accumulate-dedupes invariants across advances', {
    timeout: testTimeout,
  }, async () => {
    await adapter.initSignature(driver!, 'app', {
      storageHash: 'core',
      profileHash: 'prof',
      invariants: ['inv-b', 'inv-a'],
    });

    const matched = await adapter.updateSignature(driver!, 'app', 'core', {
      storageHash: 'next',
      profileHash: 'prof2',
      invariants: ['inv-c', 'inv-a'],
    });

    expect(matched).toBe(true);
    // Union of the seeded {a,b} and the incoming {a,c}, deduped + sorted.
    const signature = await adapter.readSignature(driver!, 'app');
    expect(signature!.invariants).toEqual(['inv-a', 'inv-b', 'inv-c']);
  });

  it('updateSignature returns false (no swap) when expectedFrom does not match', {
    timeout: testTimeout,
  }, async () => {
    await adapter.initSignature(driver!, 'app', {
      storageHash: 'core',
      profileHash: 'prof',
    });

    const matched = await adapter.updateSignature(driver!, 'app', 'stale', {
      storageHash: 'next',
      profileHash: 'prof2',
    });

    expect(matched).toBe(false);
    const signature = await adapter.readSignature(driver!, 'app');
    expect(signature!.storageHash).toBe('core');
  });

  it('deleteSignature deletes a row only while it holds the hash given', {
    timeout: testTimeout,
  }, async () => {
    await adapter.initSignature(driver!, 'pgvector', { storageHash: 'core', profileHash: 'prof' });
    await adapter.initSignature(driver!, 'app', { storageHash: 'app-core', profileHash: 'prof' });

    const stale = await adapter.deleteSignature(driver!, 'pgvector', 'other');
    const matched = await adapter.deleteSignature(driver!, 'pgvector', 'core');
    const absent = await adapter.deleteSignature(driver!, 'pgvector', 'core');

    expect({
      stale,
      matched,
      absent,
      left: [...(await adapter.readAllSignatures(driver!)).keys()].filter(
        (space) => space !== '_prisma',
      ),
    }).toEqual({ stale: false, matched: true, absent: false, left: ['app'] });
  });

  async function recordedPolicies(): Promise<readonly unknown[]> {
    const result = await driver!.query<{ policies: unknown }>('select policies from prisma.config');
    return result.rows.map((row) => row.policies);
  }

  it('initSignature records databasePolicies as the one row of prisma.config, which the config read returns and the signature does not carry', {
    timeout: testTimeout,
  }, async () => {
    await adapter.initSignature(driver!, 'app', {
      storageHash: 'core',
      profileHash: 'prof',
      databasePolicies: MIGRATE_ONLY,
    });

    expect({
      config: await recordedPolicies(),
      read: await adapter.readDatabaseConfig(driver!),
      app: await adapter.readSignature(driver!, 'app'),
    }).toEqual({
      config: [MIGRATE_ONLY],
      read: { policies: MIGRATE_ONLY },
      app: {
        storageHash: 'core',
        profileHash: 'prof',
        updatedAt: expect.any(Date),
        invariants: [],
      },
    });
  });

  it('re-stamping and advancing without databasePolicies leave the recorded policies as they were', {
    timeout: testTimeout,
  }, async () => {
    await adapter.initSignature(driver!, 'app', {
      storageHash: 'core',
      profileHash: 'prof',
      databasePolicies: MIGRATE_ONLY,
    });
    await adapter.initSignature(driver!, 'app', { storageHash: 'core2', profileHash: 'prof' });
    await adapter.updateSignature(driver!, 'app', 'core2', {
      storageHash: 'core3',
      profileHash: 'prof',
      invariants: ['inv-a'],
    });

    expect({
      storageHash: (await adapter.readSignature(driver!, 'app'))!.storageHash,
      config: await recordedPolicies(),
    }).toEqual({ storageHash: 'core3', config: [MIGRATE_ONLY] });
  });

  it('updateSignature replaces the recorded policies when given new ones, keeping one row', {
    timeout: testTimeout,
  }, async () => {
    await adapter.initSignature(driver!, 'app', {
      storageHash: 'core',
      profileHash: 'prof',
      databasePolicies: MIGRATE_ONLY,
    });

    await adapter.updateSignature(driver!, 'app', 'core', {
      storageHash: 'next',
      profileHash: 'prof',
      databasePolicies: DEFAULT_DATABASE_POLICIES,
    });

    expect(await recordedPolicies()).toEqual([DEFAULT_DATABASE_POLICIES]);
  });

  it('updateSignature records no policies when the signature has moved under it', {
    timeout: testTimeout,
  }, async () => {
    await adapter.initSignature(driver!, 'app', { storageHash: 'core', profileHash: 'prof' });

    const matched = await adapter.updateSignature(driver!, 'app', 'stale', {
      storageHash: 'next',
      profileHash: 'prof',
      databasePolicies: MIGRATE_ONLY,
    });

    expect({ matched, config: await recordedPolicies() }).toEqual({ matched: false, config: [] });
  });

  it('prisma.config refuses a second row', { timeout: testTimeout }, async () => {
    await adapter.initSignature(driver!, 'app', {
      storageHash: 'core',
      profileHash: 'prof',
      databasePolicies: MIGRATE_ONLY,
    });

    await expect(
      driver!.query(`insert into prisma.config (id, policies) values (false, '{}'::jsonb)`),
    ).rejects.toThrow(/config_single_row/);
    expect(await recordedPolicies()).toEqual([MIGRATE_ONLY]);
  });

  it('writeLedgerEntry appends a readable ledger row', { timeout: testTimeout }, async () => {
    await adapter.writeLedgerEntry(driver!, 'app', {
      edgeId: 'edge-1',
      from: 'from',
      to: 'to',
      migrationName: '001_init',
      migrationHash: 'mig',
      operations: [{ id: 'op-1' }, { id: 'op-2' }],
    });

    const ledger = await adapter.readLedger(driver!, 'app');
    expect(ledger).toHaveLength(1);
    expect(ledger[0]!.migrationName).toBe('001_init');
    expect(ledger[0]!.migrationHash).toBe('mig');
    expect(ledger[0]!.from).toBe('from');
    expect(ledger[0]!.to).toBe('to');
    expect(ledger[0]!.operationCount).toBe(2);
  });
});
