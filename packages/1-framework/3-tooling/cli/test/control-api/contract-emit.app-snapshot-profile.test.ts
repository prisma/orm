import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type * as configLoader from '@internal/config-loader';
import type { Contract } from '@internal/contract/types';
import type { EmitResult } from '@internal/emitter';
import {
  contractSnapshotDir,
  writeContractSnapshot,
} from '@internal/migration-tools/contract-snapshot-store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { executeContractEmit } from '../../src/control-api/operations/contract-emit';

const mockedEmit = vi.fn<typeof import('@internal/emitter')['emit']>();

const STORAGE_HASH = 'c'.repeat(64);
const CURRENT_CAPABILITIES = ['conn.interactiveTransactions', 'db.returning'];
const CURRENT_PROFILE_HASH = 'e'.repeat(64);
const STALE_CAPABILITIES = ['db.returning'];
const STALE_PROFILE_HASH = 'f'.repeat(64);

function contractJsonWith(profile: {
  readonly requiredCapabilities: readonly string[];
  readonly profileHash: string;
}) {
  return {
    formatVersion: 1,
    target: 'test-target',
    targetFamily: 'test-family',
    storage: { storageHash: STORAGE_HASH, tables: { user: {} } },
    domain: { namespaces: { public: {} } },
    requiredCapabilities: profile.requiredCapabilities,
    profileHash: profile.profileHash,
  };
}

function contractDtsWith(profile: {
  readonly requiredCapabilities: readonly string[];
  readonly profileHash: string;
}): string {
  const capabilities = profile.requiredCapabilities.map((key) => `'${key}'`).join(' | ');
  return [
    `export type ProfileHash = ProfileHashBase<'${profile.profileHash}'>;`,
    'export type User = { readonly id: number };',
    `type ContractBase = { readonly requiredCapabilities: readonly (${capabilities})[]; readonly profileHash: ProfileHash; };`,
    '',
  ].join('\n');
}

const current = {
  requiredCapabilities: CURRENT_CAPABILITIES,
  profileHash: CURRENT_PROFILE_HASH,
};
const stale = { requiredCapabilities: STALE_CAPABILITIES, profileHash: STALE_PROFILE_HASH };

function emittedResult(): EmitResult {
  return {
    storageHash: STORAGE_HASH,
    profileHash: CURRENT_PROFILE_HASH,
    contractJson: JSON.stringify(contractJsonWith(current)),
    contractDts: contractDtsWith(current),
  };
}

function configWritingTo(output: string) {
  return {
    family: {
      id: 'family:test',
      version: '0.0.1',
      familyId: 'test-family',
      emission: {},
      create: () => ({ deserializeContract: vi.fn() }),
    },
    target: {
      kind: 'target',
      id: 'target:test',
      version: '0.0.1',
      familyId: 'test-family',
      targetId: 'test-target',
      contractSerializer: {
        serializeContract: (contract: unknown) => contract,
        deserializeContract: (json: unknown) => json,
        normalizeStorage: (storage: unknown) => storage,
      },
    },
    adapter: {
      kind: 'adapter',
      id: 'adapter:test',
      version: '0.0.1',
      familyId: 'test-family',
      targetId: 'test-target',
    },
    extensions: [],
    contract: {
      source: {
        format: 'typescript' as const,
        load: async () => ({
          ok: true as const,
          value: { requiredCapabilities: [], extensions: {} } as unknown as Contract,
        }),
      },
      output,
      typesModule: '@acme/orm-db/contract-types',
    },
  } as unknown as configLoader.PrismaConfig;
}

describe('contract emit and the app snapshot under the emitted storage hash', () => {
  let tmpDir = '';
  let migrationsDir = '';
  let snapshotDir = '';

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'contract-emit-app-snapshot-'));
    migrationsDir = join(tmpDir, 'migrations');
    snapshotDir = contractSnapshotDir(migrationsDir, STORAGE_HASH);
    mockedEmit.mockReset();
    mockedEmit.mockResolvedValue(emittedResult());
  });

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  function emit(options: { readonly outputPath?: string } = {}) {
    return executeContractEmit(
      {
        config: configWritingTo(join(tmpDir, 'src/contract.json')),
        cwd: tmpDir,
        ...options,
      },
      { emit: mockedEmit },
    );
  }

  async function readSnapshot() {
    return {
      json: await readFile(join(snapshotDir, 'contract.json'), 'utf-8'),
      dts: await readFile(join(snapshotDir, 'contract.d.ts'), 'utf-8'),
    };
  }

  it('gets the emitted required capabilities and profile hash when it has others', async () => {
    await writeContractSnapshot(migrationsDir, STORAGE_HASH, {
      contractJson: contractJsonWith(stale),
      contractDts: contractDtsWith(stale),
    });

    const result = await emit();

    const snapshot = await readSnapshot();
    expect(JSON.parse(snapshot.json)).toEqual(contractJsonWith(current));
    expect(snapshot.dts).toBe(
      `export type ProfileHash = ProfileHashBase<'${CURRENT_PROFILE_HASH}'>; export type User = { readonly id: number }; type ContractBase = { readonly requiredCapabilities: readonly ('conn.interactiveTransactions' | 'db.returning')[]; readonly profileHash: ProfileHash; };\n`,
    );
    expect(result.rewrittenAppSnapshot).toEqual({
      dir: snapshotDir,
      previousProfileHash: STALE_PROFILE_HASH,
      profileHash: CURRENT_PROFILE_HASH,
    });
  });

  it('keeps every other part of a stale snapshot', async () => {
    const staleJson = {
      ...contractJsonWith(stale),
      domain: { namespaces: { public: { models: { User: { kept: true } } } } },
    };
    await writeContractSnapshot(migrationsDir, STORAGE_HASH, {
      contractJson: staleJson,
      contractDts: contractDtsWith(stale),
    });

    await emit();

    const snapshot = await readSnapshot();
    expect(JSON.parse(snapshot.json)).toEqual({
      ...staleJson,
      requiredCapabilities: CURRENT_CAPABILITIES,
      profileHash: CURRENT_PROFILE_HASH,
    });
    expect(snapshot.dts).toContain('export type User = { readonly id: number };');
  });

  it('leaves a snapshot that already has the emitted profile byte for byte', async () => {
    await writeContractSnapshot(migrationsDir, STORAGE_HASH, {
      contractJson: contractJsonWith(current),
      contractDts: contractDtsWith(current),
    });
    const before = await readSnapshot();

    const result = await emit();

    expect(await readSnapshot()).toEqual(before);
    expect(result.rewrittenAppSnapshot).toBeUndefined();
  });

  it('leaves a stale snapshot alone when the contract goes to an output path of its own', async () => {
    await writeContractSnapshot(migrationsDir, STORAGE_HASH, {
      contractJson: contractJsonWith(stale),
      contractDts: contractDtsWith(stale),
    });
    const before = await readSnapshot();

    const result = await emit({ outputPath: join(tmpDir, 'elsewhere') });

    expect(await readSnapshot()).toEqual(before);
    expect(result.rewrittenAppSnapshot).toBeUndefined();
  });

  it('rewrites nothing when no snapshot has the emitted storage hash', async () => {
    const result = await emit();

    expect(result.rewrittenAppSnapshot).toBeUndefined();
  });
});
