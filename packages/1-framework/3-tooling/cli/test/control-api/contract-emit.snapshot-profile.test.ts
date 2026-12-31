import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PrismaConfig } from '@internal/config/config-types';
import { computeStorageHash } from '@internal/contract/hashing';
import type { Contract } from '@internal/contract/types';
import type { EmitResult } from '@internal/emitter';
import {
  contractSnapshotDir,
  writeContractSnapshot,
} from '@internal/migration-tools/contract-snapshot-store';
import { InvariantError } from '@internal/utils/invariant-error';
import { structuredError } from '@internal/utils/structured-error';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { executeContractEmit } from '../../src/control-api/operations/contract-emit';

const mockedEmit = vi.fn<typeof import('@internal/emitter')['emit']>();

const STORAGE = { tables: { user: {} } };
const STORAGE_HASH = computeStorageHash({ storage: STORAGE, normalizeStorage: (s) => s });
const CURRENT_CAPABILITIES = ['conn.interactiveTransactions', 'db.returning'];
const CURRENT_PROFILE_HASH = 'e'.repeat(64);
const STALE_CAPABILITIES = ['db.returning'];
const STALE_PROFILE_HASH = 'f'.repeat(64);

interface Profile {
  readonly requiredCapabilities: readonly string[];
  readonly profileHash: string;
}

const current: Profile = {
  requiredCapabilities: CURRENT_CAPABILITIES,
  profileHash: CURRENT_PROFILE_HASH,
};
const stale: Profile = {
  requiredCapabilities: STALE_CAPABILITIES,
  profileHash: STALE_PROFILE_HASH,
};

function contractJsonWith(profile: Profile) {
  return {
    formatVersion: 1,
    target: 'test-target',
    targetFamily: 'test-family',
    storage: { storageHash: STORAGE_HASH, ...STORAGE },
    domain: { namespaces: { public: {} } },
    requiredCapabilities: profile.requiredCapabilities,
    profileHash: profile.profileHash,
  };
}

/** Stands in for the emitter's rendering: the declarations name the contract's profile, the way `generateContractDts` does, across several lines. */
function contractDtsWith(profile: Profile): string {
  const capabilities = profile.requiredCapabilities.map((key) => `'${key}'`).join(' | ');
  return [
    `export type ProfileHash = ProfileHashBase<'${profile.profileHash}'>;`,
    'export type User = { readonly id: number };',
    'type ContractBase = {',
    `  readonly requiredCapabilities: readonly (${capabilities})[];`,
    '  readonly profileHash: ProfileHash;',
    '};',
    '',
  ].join('\n');
}

function emittedResult(): EmitResult {
  return {
    storageHash: STORAGE_HASH,
    profileHash: CURRENT_PROFILE_HASH,
    contractJson: JSON.stringify(contractJsonWith(current)),
    contractDts: contractDtsWith(current),
  };
}

function renderedFrom(contract: Contract): EmitResult {
  return { ...emittedResult(), contractDts: contractDtsWith(contract) };
}

const familyRefuses = 'refusedByFamily';
const familyRefusesWithCurrentProfile = 'refusedByFamilyWithCurrentProfile';

function configWritingTo(output: string) {
  return {
    family: {
      id: 'family:test',
      version: '0.0.1',
      familyId: 'test-family',
      emission: {},
      create: () => ({
        deserializeContract: (json: Record<string, unknown>) => {
          if (familyRefuses in json) throw new Error('The family does not read this contract');
          if (
            familyRefusesWithCurrentProfile in json &&
            json['profileHash'] === CURRENT_PROFILE_HASH
          ) {
            throw new Error('The family does not read this contract with the current profile');
          }
          return json;
        },
      }),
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
  } as unknown as PrismaConfig;
}

describe('contract emit and the snapshot under the emitted storage hash', () => {
  let tmpDir = '';
  let migrationsDir = '';
  let snapshotDir = '';

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'contract-emit-snapshot-profile-'));
    migrationsDir = join(tmpDir, 'migrations');
    snapshotDir = contractSnapshotDir(migrationsDir, STORAGE_HASH);
    mockedEmit.mockReset();
    mockedEmit
      .mockResolvedValueOnce(emittedResult())
      .mockImplementation(async (contract) => renderedFrom(contract));
  });

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  function emit(
    options: { readonly outputPath?: string; readonly updateSnapshotProfile?: boolean } = {},
  ) {
    return executeContractEmit(
      {
        config: configWritingTo(join(tmpDir, 'src/contract.json')),
        cwd: tmpDir,
        updateSnapshotProfile: true,
        ...options,
      },
      { emit: mockedEmit },
    );
  }

  async function readSnapshot(dir = snapshotDir) {
    return {
      json: await readFile(join(dir, 'contract.json'), 'utf-8'),
      dts: await readFile(join(dir, 'contract.d.ts'), 'utf-8'),
    };
  }

  async function freshlyWritten(contractJson: Contract) {
    const freshMigrationsDir = join(tmpDir, 'fresh');
    const { dir } = await writeContractSnapshot(freshMigrationsDir, STORAGE_HASH, {
      contractJson,
      contractDts: contractDtsWith(contractJson),
    });
    return readSnapshot(dir);
  }

  async function writeSnapshotFiles(files: { readonly json: string; readonly dts: string }) {
    await mkdir(snapshotDir, { recursive: true });
    await writeFile(join(snapshotDir, 'contract.json'), files.json);
    await writeFile(join(snapshotDir, 'contract.d.ts'), files.dts);
  }

  async function expectLeftAlone(result: Awaited<ReturnType<typeof emit>>, before: unknown) {
    expect(await readSnapshot()).toEqual(before);
    expect(result.rewrittenSnapshot).toBeUndefined();
  }

  async function expectLeftAloneFor(
    result: Awaited<ReturnType<typeof emit>>,
    before: unknown,
    leftAlone: {
      readonly kind: string;
      readonly reason: unknown;
      readonly refusedByReaders: boolean;
    },
  ) {
    await expectLeftAlone(result, before);
    expect(result.snapshotLeftAlone).toEqual({ dir: snapshotDir, ...leftAlone });
  }

  it('is written again with the emitted profile, as a fresh write of it would be', async () => {
    await writeContractSnapshot(migrationsDir, STORAGE_HASH, {
      contractJson: contractJsonWith(stale),
      contractDts: contractDtsWith(stale),
    });

    const result = await emit();

    expect(await readSnapshot()).toEqual(
      await freshlyWritten(contractJsonWith(current) as unknown as Contract),
    );
    expect(result.rewrittenSnapshot).toEqual({
      dir: snapshotDir,
      previousProfileHash: STALE_PROFILE_HASH,
      profileHash: CURRENT_PROFILE_HASH,
    });
  });

  it('keeps every other part of the snapshot, and renders its types from it', async () => {
    const staleJson = {
      ...contractJsonWith(stale),
      domain: { namespaces: { public: { models: { User: { kept: true } } } } },
    };
    await writeContractSnapshot(migrationsDir, STORAGE_HASH, {
      contractJson: staleJson,
      contractDts: contractDtsWith(stale),
    });

    await emit();

    const updatedJson = {
      ...staleJson,
      requiredCapabilities: CURRENT_CAPABILITIES,
      profileHash: CURRENT_PROFILE_HASH,
    };
    expect(JSON.parse((await readSnapshot()).json)).toEqual(updatedJson);
    expect(mockedEmit).toHaveBeenLastCalledWith(
      updatedJson,
      expect.anything(),
      expect.anything(),
      expect.not.objectContaining({ outputJsonPath: expect.anything() }),
    );
  });

  it('leaves a snapshot that already has the emitted profile byte for byte', async () => {
    await writeContractSnapshot(migrationsDir, STORAGE_HASH, {
      contractJson: contractJsonWith(current),
      contractDts: contractDtsWith(current),
    });
    const before = await readSnapshot();

    await expectLeftAlone(await emit(), before);
  });

  it('leaves a stale snapshot alone when the contract goes to an output path of its own', async () => {
    await writeContractSnapshot(migrationsDir, STORAGE_HASH, {
      contractJson: contractJsonWith(stale),
      contractDts: contractDtsWith(stale),
    });
    const before = await readSnapshot();

    await expectLeftAlone(await emit({ outputPath: join(tmpDir, 'elsewhere') }), before);
  });

  it('leaves a stale snapshot alone unless asked to update it, as the vite plugin does not', async () => {
    await writeContractSnapshot(migrationsDir, STORAGE_HASH, {
      contractJson: contractJsonWith(stale),
      contractDts: contractDtsWith(stale),
    });
    const before = await readSnapshot();

    await expectLeftAlone(await emit({ updateSnapshotProfile: false }), before);
  });

  it('leaves a snapshot for another target under the same storage hash byte for byte', async () => {
    await writeContractSnapshot(migrationsDir, STORAGE_HASH, {
      contractJson: { ...contractJsonWith(stale), target: 'other-target' },
      contractDts: contractDtsWith(stale),
    });
    const before = await readSnapshot();

    await expectLeftAloneFor(await emit(), before, {
      kind: 'other-target',
      reason:
        'It is a contract for the target "other-target", and the emitted contract is for "test-target".',
      refusedByReaders: false,
    });
  });

  it('says whether the family refuses a snapshot for another target as it is stored', async () => {
    await writeSnapshotFiles({
      json: `${JSON.stringify({ ...contractJsonWith(stale), target: 'other-target', [familyRefuses]: true })}\n`,
      dts: contractDtsWith(stale),
    });

    expect((await emit()).snapshotLeftAlone).toMatchObject({
      kind: 'other-target',
      refusedByReaders: true,
    });
  });

  it('leaves a snapshot of another shape alone, such as one that still has capabilities', async () => {
    const { requiredCapabilities: _, profileHash: __, ...rest } = contractJsonWith(stale);
    await writeSnapshotFiles({
      json: `${JSON.stringify({ ...rest, capabilities: { sql: { returning: true } } })}\n`,
      dts: contractDtsWith(stale),
    });
    const before = await readSnapshot();

    await expectLeftAloneFor(await emit(), before, {
      kind: 'no-profile',
      reason: expect.stringMatching(
        /^It has no list of required capabilities or no profile hash: .*requiredCapabilities.*\.$/,
      ),
      refusedByReaders: false,
    });
  });

  it('says whether the family refuses a snapshot with no profile as it is stored', async () => {
    const { requiredCapabilities: _, profileHash: __, ...rest } = contractJsonWith(stale);
    await writeSnapshotFiles({
      json: `${JSON.stringify({ ...rest, [familyRefuses]: true })}\n`,
      dts: contractDtsWith(stale),
    });

    expect((await emit()).snapshotLeftAlone).toMatchObject({
      kind: 'no-profile',
      refusedByReaders: true,
    });
  });

  it('leaves an unreadable snapshot alone, and emits', async () => {
    await writeSnapshotFiles({ json: '{ "formatVersion": 1, ', dts: contractDtsWith(stale) });
    const before = await readSnapshot();

    const result = await emit();

    await expectLeftAloneFor(result, before, {
      kind: 'unreadable',
      reason: expect.stringMatching(/^It cannot be read: .*contract\.json.*\.$/),
      refusedByReaders: true,
    });
    expect(result.storageHash).toBe(STORAGE_HASH);
  });

  it('leaves alone a snapshot whose storage does not give its storage hash', async () => {
    const edited = contractJsonWith(stale);
    await writeSnapshotFiles({
      json: `${JSON.stringify({ ...edited, storage: { ...edited.storage, tables: { post: {} } } })}\n`,
      dts: contractDtsWith(stale),
    });
    const before = await readSnapshot();

    await expectLeftAloneFor(await emit(), before, {
      kind: 'content-mismatch',
      reason: expect.stringMatching(/^Its content fails the hash check: .* recomputes to .*\.$/),
      refusedByReaders: true,
    });
  });

  it('leaves alone a snapshot the family cannot read', async () => {
    await writeSnapshotFiles({
      json: `${JSON.stringify({ ...contractJsonWith(stale), [familyRefuses]: true })}\n`,
      dts: contractDtsWith(stale),
    });
    const before = await readSnapshot();

    await expectLeftAloneFor(await emit(), before, {
      kind: 'fails-validation',
      reason: 'It fails validation: The family does not read this contract.',
      refusedByReaders: true,
    });
  });

  it('says the family reads a snapshot as it is stored when only the emitted profile makes it fail validation', async () => {
    await writeSnapshotFiles({
      json: `${JSON.stringify({ ...contractJsonWith(stale), [familyRefusesWithCurrentProfile]: true })}\n`,
      dts: contractDtsWith(stale),
    });
    const before = await readSnapshot();

    await expectLeftAloneFor(await emit(), before, {
      kind: 'fails-validation',
      reason:
        'It fails validation: The family does not read this contract with the current profile.',
      refusedByReaders: false,
    });
  });

  it('leaves a readable snapshot alone when its model name prevents rendering its types', async () => {
    await writeContractSnapshot(migrationsDir, STORAGE_HASH, {
      contractJson: contractJsonWith(stale),
      contractDts: contractDtsWith(stale),
    });
    const before = await readSnapshot();
    mockedEmit.mockRejectedValueOnce(
      structuredError('CONTRACT.MODEL_TYPE_NAME_INVALID', 'Cannot emit model "unbound.string"'),
    );

    const result = await emit();

    await expectLeftAloneFor(result, before, {
      kind: 'fails-validation',
      reason: 'It fails validation: Cannot emit model "unbound.string".',
      refusedByReaders: false,
    });
    expect(await readSnapshot(join(tmpDir, 'src'))).toEqual({
      json: emittedResult().contractJson,
      dts: emittedResult().contractDts,
    });
  });

  it('propagates an invariant error while rendering the stored snapshot', async () => {
    await writeContractSnapshot(migrationsDir, STORAGE_HASH, {
      contractJson: contractJsonWith(stale),
      contractDts: contractDtsWith(stale),
    });
    const error = new InvariantError('snapshot rendering invariant failed');
    mockedEmit.mockRejectedValueOnce(error);

    await expect(emit()).rejects.toBe(error);
  });

  it('rewrites nothing and reports nothing when no snapshot has the emitted storage hash', async () => {
    const result = await emit();

    expect(result).not.toHaveProperty('rewrittenSnapshot');
    expect(result).not.toHaveProperty('snapshotLeftAlone');
  });

  it('reports nothing for a snapshot that already has the emitted profile', async () => {
    await writeContractSnapshot(migrationsDir, STORAGE_HASH, {
      contractJson: contractJsonWith(current),
      contractDts: contractDtsWith(current),
    });

    expect(await emit()).not.toHaveProperty('snapshotLeftAlone');
  });
});
