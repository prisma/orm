import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ContractSignatureRecordLike } from '../src/aggregate/signature-types';
import {
  type ContractSpaceHeadRecord,
  isPinnedSpaceFolder,
  listContractSpaceDirectories,
  verifyContractSpaces,
} from '../src/verify-contract-spaces';

describe('isPinnedSpaceFolder', () => {
  let projectMigrationsDir: string;

  beforeEach(async () => {
    projectMigrationsDir = await mkdtemp(join(tmpdir(), 'pinned-space-folder-'));
    await mkdir(join(projectMigrationsDir, 'pgvector', 'refs'), { recursive: true });
    await writeFile(join(projectMigrationsDir, 'pgvector', 'refs', 'head.json'), '{}');
    await mkdir(join(projectMigrationsDir, 'seeds', 'refs', 'head.json'), { recursive: true });
    await writeFile(join(projectMigrationsDir, 'notes'), 'a file');
  });

  afterEach(async () => {
    await rm(projectMigrationsDir, { recursive: true, force: true });
  });

  it('is true only for a folder that holds refs/head.json as a file', () => {
    expect({
      pinned: isPinnedSpaceFolder(projectMigrationsDir, 'pgvector'),
      headIsADirectory: isPinnedSpaceFolder(projectMigrationsDir, 'seeds'),
      missing: isPinnedSpaceFolder(projectMigrationsDir, 'absent'),
      aFile: isPinnedSpaceFolder(projectMigrationsDir, 'notes'),
    }).toEqual({ pinned: true, headIsADirectory: false, missing: false, aFile: false });
  });
});

describe('listContractSpaceDirectories', () => {
  let projectMigrationsDir: string;

  async function makeMigrationDir(name: string): Promise<void> {
    await mkdir(join(projectMigrationsDir, name), { recursive: true });
    await writeFile(join(projectMigrationsDir, name, 'migration.json'), '{}');
  }

  async function makeContractSpaceDir(name: string): Promise<void> {
    await mkdir(join(projectMigrationsDir, name), { recursive: true });
  }

  beforeEach(async () => {
    projectMigrationsDir = await mkdtemp(join(tmpdir(), 'list-contract-space-'));
  });

  afterEach(async () => {
    await rm(projectMigrationsDir, { recursive: true, force: true });
  });

  it('returns an empty list when the migrations directory does not exist', async () => {
    const missing = join(projectMigrationsDir, 'does-not-exist');
    expect(await listContractSpaceDirectories(missing)).toEqual([]);
  });

  it('excludes timestamp-shaped migration directories that contain migration.json', async () => {
    await makeMigrationDir('20260101T0000_baseline');
    await makeMigrationDir('20260507T1100_add_users');

    expect(await listContractSpaceDirectories(projectMigrationsDir)).toEqual([]);
  });

  it('excludes a space-id-shaped directory when it contains migration.json', async () => {
    // The directory name happens to look like a space id, but the
    // presence of `migration.json` is the structural signature — users may
    // freely name their migration directories.
    await makeMigrationDir('cipherstash');

    expect(await listContractSpaceDirectories(projectMigrationsDir)).toEqual([]);
  });

  it('includes a timestamp-shaped directory with no migration.json (verifier no longer trusts the name)', async () => {
    await makeContractSpaceDir('20260101T0000_baseline');
    await makeContractSpaceDir('cipherstash');

    expect(await listContractSpaceDirectories(projectMigrationsDir)).toEqual([
      '20260101T0000_baseline',
      'cipherstash',
    ]);
  });

  it('returns extension-space subdirectories sorted alphabetically', async () => {
    await makeContractSpaceDir('pgvector');
    await makeContractSpaceDir('cipherstash');
    await makeContractSpaceDir('audit');

    expect(await listContractSpaceDirectories(projectMigrationsDir)).toEqual([
      'audit',
      'cipherstash',
      'pgvector',
    ]);
  });

  it('returns contract-space dirs alongside skipping migration dirs', async () => {
    await makeMigrationDir('20260101T0000_baseline');
    await makeContractSpaceDir('cipherstash');
    await makeMigrationDir('20260507T1100_add_users');
    await makeContractSpaceDir('pgvector');

    expect(await listContractSpaceDirectories(projectMigrationsDir)).toEqual([
      'cipherstash',
      'pgvector',
    ]);
  });

  it('skips files (only directory entries are reported)', async () => {
    await writeFile(join(projectMigrationsDir, 'cipherstash'), 'i am a file');
    await makeContractSpaceDir('pgvector');

    expect(await listContractSpaceDirectories(projectMigrationsDir)).toEqual(['pgvector']);
  });

  it('skips dot-prefixed directories', async () => {
    await mkdir(join(projectMigrationsDir, '.git'));
    await mkdir(join(projectMigrationsDir, '.tmp'));
    await makeContractSpaceDir('cipherstash');

    expect(await listContractSpaceDirectories(projectMigrationsDir)).toEqual(['cipherstash']);
  });

  it('skips the reserved snapshots/ contract snapshot store directory', async () => {
    await makeContractSpaceDir('snapshots');
    await makeContractSpaceDir('cipherstash');

    expect(await listContractSpaceDirectories(projectMigrationsDir)).toEqual(['cipherstash']);
  });
});

describe('verifyContractSpaces', () => {
  const cipherstashHead: ContractSpaceHeadRecord = {
    hash: '0000000000000000000000000000000000000000000000000000000000000001',
    invariants: ['cipherstash:install-v1'],
  };
  const pgvectorHead: ContractSpaceHeadRecord = {
    hash: '0000000000000000000000000000000000000000000000000000000000000002',
    invariants: ['pgvector:install-v1'],
  };

  const signatureOf = (head: ContractSpaceHeadRecord): ContractSignatureRecordLike => ({
    storageHash: head.hash,
    invariants: [...head.invariants],
  });

  it("returns ok for today's single-app project (no extensions, no extra dirs, no extra signatures)", () => {
    const result = verifyContractSpaces({
      signatureLocation: 'prisma.signatures',
      loadedSpaces: new Set(['app']),
      spaceDirsOnDisk: [],
      headRefsBySpace: new Map(),
      signatureRowsBySpace: new Map(),
    });
    expect(result.ok).toBe(true);
  });

  it('returns ok when loadedSpaces match contract-space dirs and signature rows exactly', () => {
    const result = verifyContractSpaces({
      signatureLocation: 'prisma.signatures',
      loadedSpaces: new Set(['app', 'cipherstash']),
      spaceDirsOnDisk: ['cipherstash'],
      headRefsBySpace: new Map([['cipherstash', cipherstashHead]]),
      signatureRowsBySpace: new Map([['cipherstash', signatureOf(cipherstashHead)]]),
    });
    expect(result.ok).toBe(true);
  });

  it('rejects when extensions declares a space without a contract-space dir on disk (declaredButUnmigrated)', () => {
    const result = verifyContractSpaces({
      signatureLocation: 'prisma.signatures',
      loadedSpaces: new Set(['app', 'cipherstash']),
      spaceDirsOnDisk: [],
      headRefsBySpace: new Map(),
      signatureRowsBySpace: new Map(),
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0]).toMatchObject({
      kind: 'declaredButUnmigrated',
      spaceId: 'cipherstash',
    });
  });

  it('rejects when a contract-space dir on disk is not in extensions (orphanSpaceDir)', () => {
    const result = verifyContractSpaces({
      signatureLocation: 'prisma.signatures',
      loadedSpaces: new Set(['app']),
      spaceDirsOnDisk: ['cipherstash'],
      headRefsBySpace: new Map([['cipherstash', cipherstashHead]]),
      signatureRowsBySpace: new Map(),
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0]).toMatchObject({
      kind: 'orphanSpaceDir',
      spaceId: 'cipherstash',
    });
  });

  it('rejects when a signature row exists for a space not in extensions (orphanSignature)', () => {
    const result = verifyContractSpaces({
      signatureLocation: 'prisma.signatures',
      loadedSpaces: new Set(['app']),
      spaceDirsOnDisk: [],
      headRefsBySpace: new Map(),
      signatureRowsBySpace: new Map([['cipherstash', signatureOf(cipherstashHead)]]),
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0]).toMatchObject({
      kind: 'orphanSignature',
      spaceId: 'cipherstash',
    });
  });

  it('names the signature location the target gives in the orphan signature remediation', () => {
    const result = verifyContractSpaces({
      signatureLocation: '_prisma_marker',
      loadedSpaces: new Set(['app']),
      spaceDirsOnDisk: [],
      headRefsBySpace: new Map(),
      signatureRowsBySpace: new Map([['cipherstash', signatureOf(cipherstashHead)]]),
    });
    expect(result).toEqual({
      ok: false,
      violations: [
        {
          kind: 'orphanSignature',
          spaceId: 'cipherstash',
          remediation:
            "Orphan contract signature row for space 'cipherstash' (no longer in extensions); remediation: manually delete the row from `_prisma_marker`.",
        },
      ],
    });
  });

  it('rejects when signature hash does not match on-disk head hash for a loaded space (hashMismatch)', () => {
    const driftedSignature: ContractSignatureRecordLike = {
      storageHash: '00000000000000000000000000000000000000000000000000000000000000ff',
      invariants: cipherstashHead.invariants,
    };
    const result = verifyContractSpaces({
      signatureLocation: 'prisma.signatures',
      loadedSpaces: new Set(['app', 'cipherstash']),
      spaceDirsOnDisk: ['cipherstash'],
      headRefsBySpace: new Map([['cipherstash', cipherstashHead]]),
      signatureRowsBySpace: new Map([['cipherstash', driftedSignature]]),
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.violations).toContainEqual(
      expect.objectContaining({
        kind: 'hashMismatch',
        spaceId: 'cipherstash',
        priorHeadHash: cipherstashHead.hash,
        signatureHash: driftedSignature.storageHash,
      }),
    );
  });

  it("rejects when signature invariants don't cover on-disk invariants (invariantsMismatch)", () => {
    const partialSignature: ContractSignatureRecordLike = {
      storageHash: cipherstashHead.hash,
      invariants: [],
    };
    const result = verifyContractSpaces({
      signatureLocation: 'prisma.signatures',
      loadedSpaces: new Set(['app', 'cipherstash']),
      spaceDirsOnDisk: ['cipherstash'],
      headRefsBySpace: new Map([['cipherstash', cipherstashHead]]),
      signatureRowsBySpace: new Map([['cipherstash', partialSignature]]),
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.violations).toContainEqual(
      expect.objectContaining({
        kind: 'invariantsMismatch',
        spaceId: 'cipherstash',
      }),
    );
  });

  it('aggregates multiple violations across spaces deterministically (alphabetical by spaceId)', () => {
    const result = verifyContractSpaces({
      signatureLocation: 'prisma.signatures',
      loadedSpaces: new Set(['app', 'cipherstash']),
      spaceDirsOnDisk: ['orphan-z', 'orphan-a'],
      headRefsBySpace: new Map([
        ['orphan-a', cipherstashHead],
        ['orphan-z', pgvectorHead],
      ]),
      signatureRowsBySpace: new Map([
        ['orphan-signature-1', signatureOf(cipherstashHead)],
        ['orphan-signature-2', signatureOf(pgvectorHead)],
      ]),
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    const kindsAndIds = result.violations.map((v) => `${v.kind}:${v.spaceId}`);
    expect(kindsAndIds).toEqual([
      'declaredButUnmigrated:cipherstash',
      'orphanSignature:orphan-signature-1',
      'orphanSignature:orphan-signature-2',
      'orphanSpaceDir:orphan-a',
      'orphanSpaceDir:orphan-z',
    ]);
  });

  it('every violation includes a remediation hint', () => {
    const driftedSignature: ContractSignatureRecordLike = {
      storageHash: '00000000000000000000000000000000000000000000000000000000000000ff',
      invariants: [],
    };
    const result = verifyContractSpaces({
      signatureLocation: 'prisma.signatures',
      loadedSpaces: new Set(['app', 'pgvector']),
      spaceDirsOnDisk: ['orphan'],
      headRefsBySpace: new Map([['orphan', cipherstashHead]]),
      signatureRowsBySpace: new Map([
        ['ghost', signatureOf(cipherstashHead)],
        ['pgvector', driftedSignature],
      ]),
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    for (const v of result.violations) {
      expect(typeof v.remediation).toBe('string');
      expect(v.remediation.length).toBeGreaterThan(0);
    }
  });

  it("treats 'app' signature rows as expected (app is always loaded)", () => {
    const appSignature: ContractSignatureRecordLike = {
      storageHash: 'dead',
      invariants: [],
    };
    const result = verifyContractSpaces({
      signatureLocation: 'prisma.signatures',
      loadedSpaces: new Set(['app']),
      spaceDirsOnDisk: [],
      headRefsBySpace: new Map(),
      signatureRowsBySpace: new Map([['app', appSignature]]),
    });
    expect(result.ok).toBe(true);
  });
});
