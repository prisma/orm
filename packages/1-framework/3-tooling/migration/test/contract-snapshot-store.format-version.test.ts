import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  contractSnapshotDir,
  readContractSnapshotJson,
  readContractSnapshotJsonTolerant,
  writeContractSnapshot,
} from '../src/contract-snapshot-store';

const STORAGE_HASH = 'e'.repeat(64);

describe('contract snapshot format version', () => {
  let migrationsDir: string;
  const jsonPath = () => join(contractSnapshotDir(migrationsDir, STORAGE_HASH), 'contract.json');

  beforeEach(async () => {
    migrationsDir = await mkdtemp(join(tmpdir(), 'snapshot-format-version-'));
  });

  afterEach(async () => {
    await rm(migrationsDir, { recursive: true, force: true });
  });

  async function writeSnapshot(document: Record<string, unknown>): Promise<void> {
    await mkdir(contractSnapshotDir(migrationsDir, STORAGE_HASH), { recursive: true });
    await writeFile(jsonPath(), JSON.stringify(document));
  }

  const newer = { formatVersion: 3, storage: { storageHash: STORAGE_HASH } };
  const releaseCandidate = { schemaVersion: '1', storage: { storageHash: STORAGE_HASH } };
  const unversioned = { storage: { storageHash: STORAGE_HASH } };

  it.each([1, 2])(
    'is stored and read back in version %i when the contract is in it',
    async (formatVersion) => {
      const contractJson = { formatVersion, storage: { storageHash: STORAGE_HASH } };
      await writeContractSnapshot(migrationsDir, STORAGE_HASH, { contractJson, contractDts: '' });
      expect(JSON.parse(await readFile(jsonPath(), 'utf-8'))).toEqual(contractJson);
      expect(await readContractSnapshotJson(migrationsDir, STORAGE_HASH)).toEqual(contractJson);
      expect(await readContractSnapshotJsonTolerant(migrationsDir, STORAGE_HASH)).toEqual(
        contractJson,
      );
    },
  );

  it('is refused by the strict read when a newer release wrote it, naming the file', async () => {
    await writeSnapshot(newer);
    await expect(readContractSnapshotJson(migrationsDir, STORAGE_HASH)).rejects.toMatchObject({
      code: 'CONTRACT.FORMAT_VERSION_NEWER',
      where: { path: jsonPath() },
    });
  });

  it('is refused by the strict read when a release candidate wrote it, advising the upgrade instructions', async () => {
    await writeSnapshot(releaseCandidate);
    await expect(readContractSnapshotJson(migrationsDir, STORAGE_HASH)).rejects.toMatchObject({
      code: 'CONTRACT.FORMAT_VERSION_MISSING',
      fix: expect.stringMatching(/^A pre-release of Prisma 8 wrote this file\./),
      where: { path: jsonPath() },
    });
  });

  it('is refused by the strict read when it has no version field at all, advising a restore and not an emit', async () => {
    await writeSnapshot(unversioned);
    await expect(readContractSnapshotJson(migrationsDir, STORAGE_HASH)).rejects.toMatchObject({
      code: 'CONTRACT.FORMAT_VERSION_MISSING',
      message: `The contract snapshot "${jsonPath()}" has no format version`,
      nextActions: [{ kind: 'user-choice', label: 'Restore the snapshot from version control' }],
    });
  });

  it('is never treated as absent by the tolerant read', async () => {
    await writeSnapshot(newer);
    await expect(
      readContractSnapshotJsonTolerant(migrationsDir, STORAGE_HASH),
    ).rejects.toMatchObject({ code: 'CONTRACT.FORMAT_VERSION_NEWER', where: { path: jsonPath() } });
  });

  it('is refused by the tolerant read when a release candidate wrote it', async () => {
    await writeSnapshot(releaseCandidate);
    await expect(
      readContractSnapshotJsonTolerant(migrationsDir, STORAGE_HASH),
    ).rejects.toMatchObject({
      code: 'CONTRACT.FORMAT_VERSION_MISSING',
      where: { path: jsonPath() },
    });
  });

  it('is refused by the tolerant read when it has no version field at all', async () => {
    await writeSnapshot(unversioned);
    await expect(
      readContractSnapshotJsonTolerant(migrationsDir, STORAGE_HASH),
    ).rejects.toMatchObject({
      code: 'CONTRACT.FORMAT_VERSION_MISSING',
      nextActions: [{ kind: 'user-choice', label: 'Restore the snapshot from version control' }],
    });
  });
});
