import { APP_SPACE_ID, DEFAULT_DATABASE_POLICIES } from '@internal/framework-components/control';
import type { SqlControlDriverInstance } from '@internal/sql-contract/types';
import { describe, expect, it } from 'vitest';
import type { SqlControlAdapter } from '../src/core/control-adapter';
import { createSqlFamilyInstance } from '../src/core/control-instance';
import { buildContract, FIXTURE_HASH, makeStack } from './control-instance-stack.helpers';

interface StoredSignature {
  readonly storageHash: string;
  readonly profileHash: string;
  readonly meta?: Record<string, unknown>;
}

const EXT_SPACE_ID = 'pgvector';
const EXT_HASH = 'e'.repeat(64);

/**
 * An adapter over an in-memory signature table whose transaction restores the
 * table when the callback throws, so a test can tell committed writes from
 * rolled-back ones.
 */
function createSignatureStore(
  initial: Record<string, StoredSignature>,
  options: {
    readonly casLosesOn?: string;
    readonly holdsSignatureLockOutsideTransaction?: boolean;
    readonly recordedPolicies?: unknown;
  } = {},
) {
  let signatures = new Map(Object.entries(initial));
  const events: string[] = [];
  const adapter = {
    familyId: 'sql',
    targetId: 'postgres',
    signatureLocation: 'stub_signatures',
    databaseConfigLocation: 'stub_config',
    async readDatabaseConfig() {
      events.push('read config');
      return { policies: options.recordedPolicies };
    },
    async withTransaction<T>(_driver: unknown, fn: () => Promise<T>): Promise<T> {
      const snapshot = new Map(signatures);
      events.push('BEGIN');
      try {
        const result = await fn();
        events.push('COMMIT');
        return result;
      } catch (error) {
        signatures = snapshot;
        events.push('ROLLBACK');
        throw error;
      }
    },
    async lockSignature() {
      events.push('lock');
    },
    ...(options.holdsSignatureLockOutsideTransaction === true
      ? {
          async holdSignatureLock<T>(_driver: unknown, work: () => Promise<T>): Promise<T> {
            events.push('hold lock');
            try {
              return await work();
            } finally {
              events.push('release lock');
            }
          },
        }
      : {}),
    async recordDatabasePolicies(_driver: unknown, policies: unknown) {
      events.push(`record policies ${JSON.stringify(policies)}`);
    },
    async readSignature(_driver: unknown, space: string) {
      const stored = signatures.get(space);
      return stored === undefined ? null : { ...stored, updatedAt: new Date(), invariants: [] };
    },
    async insertSignature(_driver: unknown, space: string, destination: StoredSignature) {
      events.push(`insert ${space}`);
      signatures.set(space, {
        storageHash: destination.storageHash,
        profileHash: destination.profileHash,
      });
    },
    async updateSignature(
      _driver: unknown,
      space: string,
      expectedFrom: string,
      destination: StoredSignature,
    ) {
      events.push(`update ${space}`);
      if (space === options.casLosesOn) {
        signatures.set(space, { storageHash: 'moved-mid-write', profileHash: 'moved-profile' });
        return false;
      }
      if (signatures.get(space)?.storageHash !== expectedFrom) {
        return false;
      }
      signatures.set(space, {
        storageHash: destination.storageHash,
        profileHash: destination.profileHash,
      });
      return true;
    },
    async deleteSignature(_driver: unknown, space: string, storageHash: string) {
      events.push(`delete ${space}`);
      if (signatures.get(space)?.storageHash !== storageHash) return false;
      signatures.delete(space);
      return true;
    },
  };
  return {
    instance: createSqlFamilyInstance(
      makeStack({
        createAdapter: () =>
          // The stub implements only the signature surface signSpaces touches.
          adapter as unknown as SqlControlAdapter<string>,
      }),
    ),
    events,
    driver: {
      async query(sql: string) {
        events.push(sql);
        return { rows: [] };
      },
    } as unknown as SqlControlDriverInstance<string>,
    signatures: () => Object.fromEntries(signatures),
  };
}

const driver = {} as SqlControlDriverInstance<string>;
const appContract = buildContract();
const extContract = buildContract({ storageHash: EXT_HASH, profileHash: 'ext-profile' });
const appHashes = { storageHash: FIXTURE_HASH, profileHash: 'fixture-profile-v1' };

describe('sql family signatureLocation', () => {
  it('names the signature location its control adapter names', () => {
    expect(createSignatureStore({}).instance.signatureLocation).toBe('stub_signatures');
  });
});

describe("sql family database's config", () => {
  it('names the config location its control adapter names', () => {
    expect(createSignatureStore({}).instance.databaseConfigLocation).toBe('stub_config');
  });

  it('reads the config through its control adapter, whatever the signatures hold', async () => {
    const store = createSignatureStore({}, { recordedPolicies: { change: ['migrate'] } });

    expect(await store.instance.readDatabaseConfig({ driver })).toEqual({
      policies: { change: ['migrate'] },
    });
  });

  it('records the policies through its control adapter, writing no signature', async () => {
    const store = createSignatureStore({});

    await store.instance.recordDatabasePolicies({ driver, policies: DEFAULT_DATABASE_POLICIES });

    expect(store.events).toEqual([`record policies ${JSON.stringify(DEFAULT_DATABASE_POLICIES)}`]);
  });
});

describe('sql family signSpaces', () => {
  it('writes the signature of every space in one transaction', async () => {
    const store = createSignatureStore({
      [EXT_SPACE_ID]: { storageHash: 'old-ext', profileHash: 'old-ext-profile' },
    });

    const { outcomes: signatures } = await store.instance.signSpaces({
      driver,
      spaces: [
        { space: APP_SPACE_ID, contract: appContract, expected: null },
        {
          space: EXT_SPACE_ID,
          contract: extContract,
          expected: { storageHash: 'old-ext', profileHash: 'old-ext-profile' },
        },
      ],
    });

    expect(signatures).toEqual([
      { status: 'created', space: APP_SPACE_ID, contract: appHashes },
      {
        status: 'updated',
        space: EXT_SPACE_ID,
        contract: { storageHash: EXT_HASH, profileHash: 'ext-profile' },
        previous: { storageHash: 'old-ext', profileHash: 'old-ext-profile' },
      },
    ]);
    expect(store.events).toEqual([
      'BEGIN',
      'lock',
      'insert app',
      `update ${EXT_SPACE_ID}`,
      'COMMIT',
    ]);
    expect(store.signatures()).toEqual({
      [APP_SPACE_ID]: { storageHash: FIXTURE_HASH, profileHash: 'fixture-profile-v1' },
      [EXT_SPACE_ID]: { storageHash: EXT_HASH, profileHash: 'ext-profile' },
    });
  });

  it('leaves a signature that already holds the contract hashes unchanged', async () => {
    const store = createSignatureStore({
      [APP_SPACE_ID]: { storageHash: FIXTURE_HASH, profileHash: 'fixture-profile-v1' },
    });

    const { outcomes: signatures } = await store.instance.signSpaces({
      driver,
      spaces: [{ space: APP_SPACE_ID, contract: appContract, expected: appHashes }],
    });

    expect(signatures).toEqual([{ status: 'unchanged', space: APP_SPACE_ID, contract: appHashes }]);
    expect(store.events).toEqual(['BEGIN', 'lock', 'COMMIT']);
  });

  it('reports a space that loses the compare-and-swap as a conflict, and signs the other spaces', async () => {
    const store = createSignatureStore(
      {
        [APP_SPACE_ID]: { storageHash: 'old-app', profileHash: 'old-app-profile' },
        [EXT_SPACE_ID]: { storageHash: 'old-ext', profileHash: 'old-ext-profile' },
      },
      { casLosesOn: EXT_SPACE_ID },
    );

    const { outcomes: signatures } = await store.instance.signSpaces({
      driver,
      spaces: [
        {
          space: APP_SPACE_ID,
          contract: appContract,
          expected: { storageHash: 'old-app', profileHash: 'old-app-profile' },
        },
        {
          space: EXT_SPACE_ID,
          contract: extContract,
          expected: { storageHash: 'old-ext', profileHash: 'old-ext-profile' },
        },
      ],
    });

    expect(signatures).toEqual([
      {
        status: 'updated',
        space: APP_SPACE_ID,
        contract: appHashes,
        previous: { storageHash: 'old-app', profileHash: 'old-app-profile' },
      },
      {
        status: 'conflict',
        reason: 'storageHash',
        space: EXT_SPACE_ID,
        contract: { storageHash: EXT_HASH, profileHash: 'ext-profile' },
        expected: { storageHash: 'old-ext', profileHash: 'old-ext-profile' },
        found: { storageHash: 'moved-mid-write', profileHash: 'moved-profile' },
      },
    ]);
    expect(store.events).toEqual([
      'BEGIN',
      'lock',
      'update app',
      `update ${EXT_SPACE_ID}`,
      'COMMIT',
    ]);
    expect(store.signatures()).toEqual({
      [APP_SPACE_ID]: { storageHash: FIXTURE_HASH, profileHash: 'fixture-profile-v1' },
      [EXT_SPACE_ID]: { storageHash: 'moved-mid-write', profileHash: 'moved-profile' },
    });
  });

  it('leaves a signature that changed after verification as it was, and signs the other spaces', async () => {
    const store = createSignatureStore({
      [APP_SPACE_ID]: { storageHash: 'moved-by-migrate', profileHash: 'moved-profile' },
    });

    const { outcomes: signatures } = await store.instance.signSpaces({
      driver,
      spaces: [
        { space: EXT_SPACE_ID, contract: extContract, expected: null },
        {
          space: APP_SPACE_ID,
          contract: appContract,
          expected: { storageHash: 'old-app', profileHash: 'old-app-profile' },
        },
      ],
    });

    expect(signatures).toEqual([
      {
        status: 'created',
        space: EXT_SPACE_ID,
        contract: { storageHash: EXT_HASH, profileHash: 'ext-profile' },
      },
      {
        status: 'conflict',
        reason: 'storageHash',
        space: APP_SPACE_ID,
        contract: appHashes,
        expected: { storageHash: 'old-app', profileHash: 'old-app-profile' },
        found: { storageHash: 'moved-by-migrate', profileHash: 'moved-profile' },
      },
    ]);
    expect(store.events).toEqual(['BEGIN', 'lock', `insert ${EXT_SPACE_ID}`, 'COMMIT']);
    expect(store.signatures()).toEqual({
      [APP_SPACE_ID]: { storageHash: 'moved-by-migrate', profileHash: 'moved-profile' },
      [EXT_SPACE_ID]: { storageHash: EXT_HASH, profileHash: 'ext-profile' },
    });
  });

  it('signs nothing when the policies changed after the check, and reports them on the application space', async () => {
    const moved = { storageHash: 'old-app', profileHash: 'old-app-profile' };
    const store = createSignatureStore(
      { [APP_SPACE_ID]: moved },
      { recordedPolicies: { change: ['migrate'] } },
    );

    const { outcomes: signatures } = await store.instance.signSpaces({
      driver,
      spaces: [
        { space: EXT_SPACE_ID, contract: extContract, expected: null },
        {
          space: APP_SPACE_ID,
          contract: appContract,
          expected: { storageHash: 'old-app', profileHash: 'old-app-profile' },
        },
      ],
      expectedDatabasePolicies: DEFAULT_DATABASE_POLICIES,
    });

    expect(signatures).toEqual([
      {
        status: 'conflict',
        reason: 'databasePolicies',
        space: APP_SPACE_ID,
        checked: DEFAULT_DATABASE_POLICIES,
        comparison: { kind: 'moved', found: { ...DEFAULT_DATABASE_POLICIES, change: ['migrate'] } },
      },
    ]);
    expect(store.signatures()).toEqual({ [APP_SPACE_ID]: moved });
  });

  it('signs an extension space without the application space when the policies still hold', async () => {
    const store = createSignatureStore(
      { [APP_SPACE_ID]: { storageHash: 'old-app', profileHash: 'old-app-profile' } },
      { recordedPolicies: { change: ['migrate'] } },
    );

    const { outcomes: signatures } = await store.instance.signSpaces({
      driver,
      spaces: [{ space: EXT_SPACE_ID, contract: extContract, expected: null }],
      expectedDatabasePolicies: { ...DEFAULT_DATABASE_POLICIES, change: ['migrate'] },
    });

    expect(signatures).toEqual([
      {
        status: 'created',
        space: EXT_SPACE_ID,
        contract: { storageHash: EXT_HASH, profileHash: 'ext-profile' },
      },
    ]);
  });

  it('signs no extension space without the application space when the policies moved', async () => {
    const store = createSignatureStore(
      { [APP_SPACE_ID]: { storageHash: 'old-app', profileHash: 'old-app-profile' } },
      { recordedPolicies: { change: ['migrate'] } },
    );

    const { outcomes: signatures } = await store.instance.signSpaces({
      driver,
      spaces: [{ space: EXT_SPACE_ID, contract: extContract, expected: null }],
      expectedDatabasePolicies: DEFAULT_DATABASE_POLICIES,
    });

    expect({ signatures, ext: store.signatures()[EXT_SPACE_ID] }).toEqual({
      signatures: [
        {
          status: 'conflict',
          reason: 'databasePolicies',
          space: APP_SPACE_ID,
          checked: DEFAULT_DATABASE_POLICIES,
          comparison: {
            kind: 'moved',
            found: { ...DEFAULT_DATABASE_POLICIES, change: ['migrate'] },
          },
        },
      ],
      ext: undefined,
    });
  });

  it('compares the policies the config records when the database has no application signature', async () => {
    const store = createSignatureStore({}, { recordedPolicies: { change: ['migrate'] } });

    const { outcomes: signatures } = await store.instance.signSpaces({
      driver,
      spaces: [{ space: APP_SPACE_ID, contract: appContract, expected: null }],
      expectedDatabasePolicies: DEFAULT_DATABASE_POLICIES,
    });

    expect({ signatures, events: store.events }).toEqual({
      signatures: [
        {
          status: 'conflict',
          reason: 'databasePolicies',
          space: APP_SPACE_ID,
          checked: DEFAULT_DATABASE_POLICIES,
          comparison: {
            kind: 'moved',
            found: { ...DEFAULT_DATABASE_POLICIES, change: ['migrate'] },
          },
        },
      ],
      events: ['BEGIN', 'lock', 'read config', 'COMMIT'],
    });
  });

  it('reports a signature written after a verification that found none as a conflict', async () => {
    const store = createSignatureStore({
      [APP_SPACE_ID]: { storageHash: 'written-by-migrate', profileHash: 'migrate-profile' },
    });

    const { outcomes: signatures } = await store.instance.signSpaces({
      driver,
      spaces: [{ space: APP_SPACE_ID, contract: appContract, expected: null }],
    });

    expect(signatures).toEqual([
      {
        status: 'conflict',
        reason: 'storageHash',
        space: APP_SPACE_ID,
        contract: appHashes,
        expected: null,
        found: { storageHash: 'written-by-migrate', profileHash: 'migrate-profile' },
      },
    ]);
    expect(store.signatures()).toEqual({
      [APP_SPACE_ID]: { storageHash: 'written-by-migrate', profileHash: 'migrate-profile' },
    });
  });

  it('takes the lock inside the transaction that writes signatures, and creates no table', async () => {
    const store = createSignatureStore({});

    await store.instance.signSpaces({
      driver: store.driver,
      spaces: [{ space: APP_SPACE_ID, contract: appContract, expected: null }],
    });

    expect(store.events).toEqual(['BEGIN', 'lock', 'insert app', 'COMMIT']);
  });

  it('writes the signatures under a lock held outside the transaction when the adapter holds one', async () => {
    const store = createSignatureStore({}, { holdsSignatureLockOutsideTransaction: true });

    await store.instance.signSpaces({
      driver: store.driver,
      spaces: [{ space: APP_SPACE_ID, contract: appContract, expected: null }],
    });

    expect(store.events).toEqual(['hold lock', 'BEGIN', 'insert app', 'COMMIT', 'release lock']);
  });

  it('removes the leftover signatures it is given in the same transaction, after signing every space, and never the Prisma contract space', async () => {
    const store = createSignatureStore({
      citext: { storageHash: 'citext-hash', profileHash: 'p' },
      moved: { storageHash: 'moved-since', profileHash: 'p' },
      _prisma: { storageHash: 'prisma-hash', profileHash: 'p' },
    });

    const { removedSignatures } = await store.instance.signSpaces({
      driver,
      spaces: [{ space: APP_SPACE_ID, contract: appContract, expected: null }],
      leftoverSignatures: [
        { space: 'citext', storageHash: 'citext-hash' },
        { space: 'moved', storageHash: 'read-before' },
        { space: '_prisma', storageHash: 'prisma-hash' },
      ],
    });

    expect({
      removedSignatures,
      events: store.events,
      left: Object.keys(store.signatures()),
    }).toEqual({
      removedSignatures: [{ space: 'citext', storageHash: 'citext-hash' }],
      events: ['BEGIN', 'lock', 'insert app', 'delete citext', 'delete moved', 'COMMIT'],
      left: ['moved', '_prisma', APP_SPACE_ID],
    });
  });

  it('removes no leftover signature when a space it signs is in conflict', async () => {
    const store = createSignatureStore({
      [APP_SPACE_ID]: { storageHash: 'moved', profileHash: 'p' },
      citext: { storageHash: 'citext-hash', profileHash: 'p' },
    });

    const { removedSignatures } = await store.instance.signSpaces({
      driver,
      spaces: [{ space: APP_SPACE_ID, contract: appContract, expected: null }],
      leftoverSignatures: [{ space: 'citext', storageHash: 'citext-hash' }],
    });

    expect({
      removedSignatures,
      deletes: store.events.filter((e) => e.startsWith('delete')),
    }).toEqual({ removedSignatures: [], deletes: [] });
  });

  it('opens no transaction when there is no space to sign', async () => {
    const store = createSignatureStore({});

    expect(await store.instance.signSpaces({ driver, spaces: [] })).toEqual({
      outcomes: [],
      removedSignatures: [],
    });
    expect(store.events).toEqual([]);
  });
});
