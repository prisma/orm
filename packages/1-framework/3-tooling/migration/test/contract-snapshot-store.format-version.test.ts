import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  contractSnapshotDir,
  readContractSnapshotJson,
  readContractSnapshotJsonTolerant,
} from '../src/contract-snapshot-store';

const STORAGE_HASH = 'e'.repeat(64);

const RESTORE_OR_REWRITE = [
  { kind: 'user-choice', label: 'Restore the snapshot from version control' },
  {
    kind: 'user-choice',
    label:
      'Or, if it is the snapshot of the emitted contract and a migration ends at that contract, delete its folder and write it again (this applies any pending migrations to the database and moves the db ref to that contract) with `{bin} db migrate --advance-ref db`, and the --db and --config that you gave, if any',
  },
  {
    kind: 'user-choice',
    label:
      'Or, if it is the snapshot of the emitted contract and no migration ends at that contract, delete its folder and write it again (this checks that the database matches contract.json, records that in the database, and moves the db ref to that contract) with `{bin} db sign`, and the --db and --config that you gave, if any',
  },
  {
    kind: 'run-command',
    label:
      'Or, if it is the head snapshot of an extension, delete its folder and write it again from the installed extension; this also emits contract.json from the contract source',
    command: '{bin} contract emit',
  },
];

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

  const newer = { formatVersion: 2, storage: { storageHash: STORAGE_HASH } };
  const releaseCandidate = { schemaVersion: '1', storage: { storageHash: STORAGE_HASH } };
  const unversioned = { storage: { storageHash: STORAGE_HASH } };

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
      why: expect.stringMatching(/ A pre-release of Prisma 8 wrote this file\.$/),
      nextActions: [
        {
          kind: 'open-url',
          label:
            'Follow the upgrade guide of each release since the one that wrote the file; the 8.0.0-rc.25 to 8.0.0-rc.26 guide says what to do before and after its `stored-files-format-version` script, which adds the format version, and its `contract-hash-inputs` script, which is also needed when 8.0.0-rc.25 or an earlier release wrote the contract',
          url: 'https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading',
        },
      ],
      where: { path: jsonPath() },
    });
  });

  it('is refused by the strict read when it has no version field at all, advising a restore and not an emit', async () => {
    await writeSnapshot(unversioned);
    await expect(readContractSnapshotJson(migrationsDir, STORAGE_HASH)).rejects.toMatchObject({
      code: 'CONTRACT.FORMAT_VERSION_MISSING',
      message: `The contract snapshot "${jsonPath()}" has no format version`,
      nextActions: RESTORE_OR_REWRITE,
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
      nextActions: RESTORE_OR_REWRITE,
    });
  });
});
