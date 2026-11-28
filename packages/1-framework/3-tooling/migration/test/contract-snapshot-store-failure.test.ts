import { existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'pathe';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fsMocks = vi.hoisted(() => ({
  writeFileFailOnCall: null as number | null,
  writeFileCount: 0,
  renameFailOnCall: null as number | null,
  renameAlsoFailOnCall: null as number | null,
  renameCount: 0,
  renameErrorCode: null as string | null,
  beforeRenameFails: null as ((dest: string) => Promise<void>) | null,
  rmFailsFor: null as RegExp | null,
}));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    writeFile: async (path: string, content: string) => {
      fsMocks.writeFileCount += 1;
      if (fsMocks.writeFileFailOnCall === fsMocks.writeFileCount) {
        throw new Error(`simulated writeFile failure on call ${fsMocks.writeFileCount}`);
      }
      return actual.writeFile(path, content);
    },
    rename: async (src: string, dest: string) => {
      fsMocks.renameCount += 1;
      if (
        fsMocks.renameFailOnCall === fsMocks.renameCount ||
        fsMocks.renameAlsoFailOnCall === fsMocks.renameCount
      ) {
        await fsMocks.beforeRenameFails?.(dest);
        const error = new Error(
          `simulated rename failure on call ${fsMocks.renameCount}`,
        ) as Error & {
          code?: string;
        };
        if (fsMocks.renameErrorCode !== null) {
          error.code = fsMocks.renameErrorCode;
        }
        throw error;
      }
      return actual.rename(src, dest);
    },
    rm: async (path: string, options?: Parameters<typeof actual.rm>[1]) => {
      if (fsMocks.rmFailsFor?.test(path)) {
        throw new Error(`simulated rm failure for ${path}`);
      }
      return actual.rm(path, options);
    },
  };
});

afterAll(() => {
  vi.doUnmock('node:fs/promises');
});

import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { CONTRACT_SNAPSHOTS_DIRNAME } from '@internal/framework-components/control';
import { contractSnapshotDir, writeContractSnapshot } from '../src/contract-snapshot-store';

const STORAGE_HASH = 'a'.repeat(64);

function contractFixture(storageHash: string) {
  return { formatVersion: 1, storage: { storageHash }, target: 'postgres' };
}

describe('writeContractSnapshot atomic-write failure handling', () => {
  let migrationsDir: string;

  beforeEach(async () => {
    fsMocks.writeFileFailOnCall = null;
    fsMocks.writeFileCount = 0;
    fsMocks.renameFailOnCall = null;
    fsMocks.renameCount = 0;
    fsMocks.renameErrorCode = null;
    migrationsDir = await mkdtemp(join(tmpdir(), 'contract-snapshot-store-failure-'));
  });

  afterEach(async () => {
    await rm(migrationsDir, { recursive: true, force: true });
  });

  it('leaves no partial entry when the contract.d.ts write fails after contract.json was written', async () => {
    fsMocks.writeFileFailOnCall = 2;

    await expect(
      writeContractSnapshot(migrationsDir, STORAGE_HASH, {
        contractJson: contractFixture(STORAGE_HASH),
        contractDts: 'export type Contract = {};',
      }),
    ).rejects.toThrow('simulated writeFile failure on call 2');

    expect(existsSync(contractSnapshotDir(migrationsDir, STORAGE_HASH))).toBe(false);
    expect(readdirSync(join(migrationsDir, CONTRACT_SNAPSHOTS_DIRNAME))).toEqual([]);
  });

  it('leaves no partial entry when the contract.json write fails', async () => {
    fsMocks.writeFileFailOnCall = 1;

    await expect(
      writeContractSnapshot(migrationsDir, STORAGE_HASH, {
        contractJson: contractFixture(STORAGE_HASH),
        contractDts: 'export type Contract = {};',
      }),
    ).rejects.toThrow('simulated writeFile failure on call 1');

    expect(existsSync(contractSnapshotDir(migrationsDir, STORAGE_HASH))).toBe(false);
    expect(readdirSync(join(migrationsDir, CONTRACT_SNAPSHOTS_DIRNAME))).toEqual([]);
  });

  it('leaves no partial entry when the final rename fails for a non-race reason', async () => {
    fsMocks.renameFailOnCall = 1;
    fsMocks.renameErrorCode = 'EACCES';

    await expect(
      writeContractSnapshot(migrationsDir, STORAGE_HASH, {
        contractJson: contractFixture(STORAGE_HASH),
        contractDts: 'export type Contract = {};',
      }),
    ).rejects.toThrow('simulated rename failure on call 1');

    expect(existsSync(contractSnapshotDir(migrationsDir, STORAGE_HASH))).toBe(false);
    expect(readdirSync(join(migrationsDir, CONTRACT_SNAPSHOTS_DIRNAME))).toEqual([]);
  });

  it.each(['EEXIST', 'ENOTEMPTY'])(
    'treats a race-losing rename (%s) as write-if-absent success and cleans up the temp dir',
    async (code) => {
      fsMocks.renameFailOnCall = 1;
      fsMocks.renameErrorCode = code;

      const result = await writeContractSnapshot(migrationsDir, STORAGE_HASH, {
        contractJson: contractFixture(STORAGE_HASH),
        contractDts: 'export type Contract = {};',
      });

      expect(result).toEqual({
        written: false,
        dir: contractSnapshotDir(migrationsDir, STORAGE_HASH),
      });
      expect(readdirSync(join(migrationsDir, CONTRACT_SNAPSHOTS_DIRNAME))).toEqual([]);
    },
  );
});

describe('writeContractSnapshot replacing a snapshot, when a write fails', () => {
  let migrationsDir: string;

  beforeEach(async () => {
    migrationsDir = await mkdtemp(join(tmpdir(), 'contract-snapshot-store-replace-failure-'));
    fsMocks.writeFileFailOnCall = null;
    fsMocks.renameFailOnCall = null;
    fsMocks.renameAlsoFailOnCall = null;
    fsMocks.renameErrorCode = null;
    fsMocks.beforeRenameFails = null;
    fsMocks.rmFailsFor = null;
    await writeContractSnapshot(migrationsDir, STORAGE_HASH, {
      contractJson: contractFixture(STORAGE_HASH),
      contractDts: 'export type Contract = {};',
    });
    fsMocks.writeFileCount = 0;
    fsMocks.renameCount = 0;
  });

  afterEach(async () => {
    await rm(migrationsDir, { recursive: true, force: true });
  });

  const replaceWithMysql = () =>
    writeContractSnapshot(
      migrationsDir,
      STORAGE_HASH,
      {
        contractJson: { ...contractFixture(STORAGE_HASH), target: 'mysql' },
        contractDts: 'export type Contract = {};',
      },
      { whenPresent: 'replace' },
    );

  async function storeAfterFailure() {
    return {
      store: readdirSync(join(migrationsDir, CONTRACT_SNAPSHOTS_DIRNAME)),
      target: JSON.parse(
        await readFile(
          join(contractSnapshotDir(migrationsDir, STORAGE_HASH), 'contract.json'),
          'utf-8',
        ),
      ).target,
    };
  }

  it.each([
    ['the new contract.json write fails', { writeFile: 1 }],
    ['moving the old snapshot aside fails', { rename: 1 }],
    ['moving the new snapshot into place fails', { rename: 2 }],
  ])('keeps the old snapshot and no temporary directory when %s', async (_case, failOn) => {
    fsMocks.writeFileFailOnCall = 'writeFile' in failOn ? failOn.writeFile : null;
    fsMocks.renameFailOnCall = 'rename' in failOn ? failOn.rename : null;
    fsMocks.renameErrorCode = 'EACCES';

    await expect(replaceWithMysql()).rejects.toThrow('simulated');

    fsMocks.renameFailOnCall = null;
    expect(await storeAfterFailure()).toEqual({
      store: [STORAGE_HASH],
      target: 'postgres',
    });
  });

  it('names where the old snapshot is when moving it back fails too', async () => {
    fsMocks.renameFailOnCall = 2;
    fsMocks.renameAlsoFailOnCall = 3;
    fsMocks.renameErrorCode = 'EACCES';

    const failure = await replaceWithMysql().then(
      () => undefined,
      (error: unknown) => error,
    );

    fsMocks.renameFailOnCall = null;
    fsMocks.renameAlsoFailOnCall = null;
    const hidden = readdirSync(join(migrationsDir, CONTRACT_SNAPSHOTS_DIRNAME));
    expect({ failure, hidden }).toMatchObject({
      failure: {
        code: 'MIGRATION.CONTRACT_SNAPSHOT_REPLACE_FAILED',
        meta: {
          dir: contractSnapshotDir(migrationsDir, STORAGE_HASH),
          previousDir: expect.stringContaining(`/.old-${STORAGE_HASH}-`),
        },
      },
      hidden: [expect.stringMatching(/^\.old-/)],
    });
  });

  it.each(['EEXIST', 'ENOTEMPTY'])(
    'keeps the snapshot another writer put in place first (%s), and removes its own copies',
    async (code) => {
      fsMocks.renameFailOnCall = 2;
      fsMocks.renameErrorCode = code;
      fsMocks.beforeRenameFails = async (dest) => {
        fsMocks.beforeRenameFails = null;
        fsMocks.renameFailOnCall = null;
        await writeContractSnapshot(migrationsDir, STORAGE_HASH, {
          contractJson: { ...contractFixture(STORAGE_HASH), target: 'mariadb' },
          contractDts: 'export type Contract = {};',
        });
        expect(dest).toBe(contractSnapshotDir(migrationsDir, STORAGE_HASH));
        fsMocks.renameFailOnCall = 2;
      };

      await expect(replaceWithMysql()).resolves.toMatchObject({ written: true });

      fsMocks.renameFailOnCall = null;
      expect(await storeAfterFailure()).toEqual({ store: [STORAGE_HASH], target: 'mariadb' });
    },
  );

  it('keeps the new snapshot when the old one cannot be removed afterwards', async () => {
    fsMocks.rmFailsFor = /\/\.old-/;

    await expect(replaceWithMysql()).resolves.toMatchObject({ written: true });

    expect(await storeAfterFailure()).toMatchObject({ target: 'mysql' });
  });
});
