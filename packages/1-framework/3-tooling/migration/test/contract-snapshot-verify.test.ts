import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { computeStorageHash } from '@internal/contract/hashing';
import { APP_UPGRADE_GUIDES_URL } from '@internal/utils/upgrade-guides';
import { join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  contractSnapshotDir,
  createSnapshotContentVerifier,
  readContractSnapshotJson,
  readContractSnapshotJsonTolerant,
  writeContractSnapshot,
} from '../src/contract-snapshot-store';
import { MigrationToolsError } from '../src/errors';

const TARGET = 'postgres';
const TARGET_FAMILY = 'sql';
const storageAsGiven = (storage: unknown) => storage;

function genuineContract(storage: Record<string, unknown>) {
  const storageHash = computeStorageHash({
    storage,
    normalizeStorage: storageAsGiven,
  });
  return {
    contractJson: {
      formatVersion: 1,
      storage: { ...storage, storageHash },
      target: TARGET,
      targetFamily: TARGET_FAMILY,
    },
    storageHash: storageHash as string,
  };
}

describe('createSnapshotContentVerifier', () => {
  it('accepts a contract whose content reproduces its storage hash', () => {
    const { contractJson, storageHash } = genuineContract({ namespaces: {} });

    const verifier = createSnapshotContentVerifier(storageAsGiven);

    expect(() =>
      verifier.assertSnapshotContentMatches(contractJson, storageHash, '/store/contract.json'),
    ).not.toThrow();
  });

  it('throws CONTRACT_SNAPSHOT_CONTENT_MISMATCH naming the file and both hashes', () => {
    const { contractJson, storageHash } = genuineContract({ namespaces: {} });
    const tampered = {
      ...contractJson,
      storage: { ...contractJson.storage, namespaces: { sneaky: { entries: {} } } },
    };

    const verifier = createSnapshotContentVerifier(storageAsGiven);
    let thrown: unknown;
    try {
      verifier.assertSnapshotContentMatches(tampered, storageHash, '/store/contract.json');
    } catch (error) {
      thrown = error;
    }

    expect(MigrationToolsError.is(thrown)).toBe(true);
    const error = thrown as MigrationToolsError;
    expect(error.code).toBe('MIGRATION.CONTRACT_SNAPSHOT_CONTENT_MISMATCH');
    expect(error.why).toContain('/store/contract.json');
    expect(error.why).toContain(storageHash);
    expect(error.meta).toMatchObject({
      storageHash,
      computedHash: expect.stringMatching(/^[0-9a-f]{64}$/),
      jsonPath: '/store/contract.json',
    });
    expect(error.meta?.['computedHash']).not.toBe(storageHash);
  });

  it('names a skipped hash upgrade as a cause, then advises restoring or rewriting the snapshot where a command does', () => {
    const { contractJson, storageHash } = genuineContract({ namespaces: {} });
    const tamperedStorage = { namespaces: { sneaky: { entries: {} } } };
    const tampered = { ...contractJson, storage: { ...tamperedStorage, storageHash } };
    const { storageHash: computedHash } = genuineContract(tamperedStorage);

    const verifier = createSnapshotContentVerifier(storageAsGiven);

    expect(() =>
      verifier.assertSnapshotContentMatches(tampered, storageHash, '/store/abc/contract.json'),
    ).toThrow(
      expect.objectContaining({
        why: `The contract snapshot at "/store/abc/contract.json" is addressed by storage hash ${storageHash}, but its content recomputes to ${computedHash}. Either the project was upgraded from an earlier release of Prisma 8 without the upgrade step that rewrites every contract hash, or the file has been edited (or corrupted) since it was written. A command writes a snapshot only where none exists.`,

        nextActions: [
          {
            kind: 'open-url',
            label:
              'If the project was upgraded from an earlier release of Prisma 8, follow the app upgrade instructions of each release since, which rewrite every contract hash',
            url: APP_UPGRADE_GUIDES_URL,
          },
          { kind: 'user-choice', label: 'Otherwise restore the snapshot from version control' },
          {
            kind: 'user-choice',
            label:
              'Or, if it is the snapshot of the emitted contract and a migration ends at that contract, delete its folder and write it again (this first applies any pending migrations to the database, then moves the db ref to contract.json and writes the snapshot from it) with `{bin} db migrate --advance-ref db`, and the --db and --config that you gave, if any',
          },
          {
            kind: 'user-choice',
            label:
              'Or, if it is the snapshot of the emitted contract and no migration ends at that contract, delete its folder and write it again (this first checks that the database matches contract.json and records that in the database, then moves the db ref to contract.json and writes the snapshot from it) with `{bin} db sign`, and the --db and --config that you gave, if any',
          },
          {
            kind: 'run-command',
            label:
              'Or, if it is the head snapshot of an extension, delete its folder and write it again; this also emits contract.json from the contract source',
            command: '{bin} contract emit',
          },
        ],
      }),
    );
  });

  it('re-verifies on every assertion, so content mutated after a clean pass is caught', () => {
    const { contractJson, storageHash } = genuineContract({ namespaces: {} });
    const mutable = {
      ...contractJson,
      storage: { ...contractJson.storage } as Record<string, unknown>,
    };

    const verifier = createSnapshotContentVerifier(storageAsGiven);
    verifier.assertSnapshotContentMatches(mutable, storageHash, 'p');
    mutable.storage['namespaces'] = { sneaky: { entries: {} } };

    expect(() => verifier.assertSnapshotContentMatches(mutable, storageHash, 'p')).toThrowError(
      /CONTRACT_SNAPSHOT_CONTENT_MISMATCH|does not match/,
    );
  });
});

describe('readContractSnapshotJson content verification', () => {
  let migrationsDir: string;

  beforeEach(async () => {
    migrationsDir = await mkdtemp(join(tmpdir(), 'contract-snapshot-verify-'));
  });

  afterEach(async () => {
    await rm(migrationsDir, { recursive: true, force: true });
  });

  it('returns an untampered snapshot when a verifier is supplied', async () => {
    const { contractJson, storageHash } = genuineContract({ namespaces: {} });
    await writeContractSnapshot(migrationsDir, storageHash, {
      contractJson,
      contractDts: 'export type Contract = {};',
    });

    const read = await readContractSnapshotJson(
      migrationsDir,
      storageHash,
      createSnapshotContentVerifier(storageAsGiven),
    );

    expect(read).toEqual(contractJson);
  });

  it('rejects a snapshot whose content was edited under an unchanged hash field', async () => {
    const { contractJson, storageHash } = genuineContract({ namespaces: {} });
    await writeContractSnapshot(migrationsDir, storageHash, {
      contractJson,
      contractDts: 'export type Contract = {};',
    });
    const jsonPath = join(contractSnapshotDir(migrationsDir, storageHash), 'contract.json');
    const tampered = {
      ...contractJson,
      storage: { ...contractJson.storage, namespaces: { sneaky: { entries: {} } } },
    };
    await writeFile(jsonPath, JSON.stringify(tampered), 'utf-8');

    await expect(
      readContractSnapshotJson(
        migrationsDir,
        storageHash,
        createSnapshotContentVerifier(storageAsGiven),
      ),
    ).rejects.toMatchObject({ code: 'MIGRATION.CONTRACT_SNAPSHOT_CONTENT_MISMATCH' });
  });

  it('tolerant read resolves a tampered snapshot to undefined instead of returning it', async () => {
    const { contractJson, storageHash } = genuineContract({ namespaces: {} });
    await writeContractSnapshot(migrationsDir, storageHash, {
      contractJson,
      contractDts: 'export type Contract = {};',
    });
    const jsonPath = join(contractSnapshotDir(migrationsDir, storageHash), 'contract.json');
    const tampered = {
      ...contractJson,
      storage: { ...contractJson.storage, namespaces: { sneaky: { entries: {} } } },
    };
    await writeFile(jsonPath, JSON.stringify(tampered), 'utf-8');

    await expect(
      readContractSnapshotJsonTolerant(
        migrationsDir,
        storageHash,
        createSnapshotContentVerifier(storageAsGiven),
      ),
    ).resolves.toBeUndefined();
    await expect(readContractSnapshotJsonTolerant(migrationsDir, storageHash)).resolves.toEqual(
      tampered,
    );
  });

  it('reads without verification when no verifier is supplied', async () => {
    const { contractJson, storageHash } = genuineContract({ namespaces: {} });
    await writeContractSnapshot(migrationsDir, storageHash, {
      contractJson,
      contractDts: 'export type Contract = {};',
    });
    const jsonPath = join(contractSnapshotDir(migrationsDir, storageHash), 'contract.json');
    const tampered = {
      ...contractJson,
      storage: { ...contractJson.storage, namespaces: { x: 1 } },
    };
    await writeFile(jsonPath, JSON.stringify(tampered), 'utf-8');

    await expect(readContractSnapshotJson(migrationsDir, storageHash)).resolves.toEqual(tampered);
  });
});
