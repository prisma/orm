import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { contractSnapshotDir } from '@internal/migration-tools/contract-snapshot-store';
import { computeMigrationHash } from '@internal/migration-tools/hash';
import type { MigrationMetadata } from '@internal/migration-tools/metadata';
import { readMigrationPackage } from '@internal/migration-tools/migration-reading';
import {
  listContractSpaceDirectories,
  readContractSpaceHeadRef,
} from '@internal/migration-tools/space-directories';
import {
  emitContractSpaceArtifacts,
  spaceMigrationDirectory,
} from '@internal/migration-tools/spaces';
import { join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runContractSpaceSeedPhase } from '../../src/control-api/operations/contract-space-seed-phase';
import type { DescriptorMigrationPackage } from '../../src/utils/extension-pack-inputs';

const HASH_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const HASH_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

function makeContract(storageHash: string, extra: Record<string, unknown> = {}): unknown {
  return { formatVersion: 1, storage: { storageHash }, ...extra };
}

function makeMetadata(args: {
  readonly from: string | null;
  readonly to: string;
}): MigrationMetadata {
  return {
    from: args.from,
    to: args.to,
    migrationHash: `mh:${args.to}`,
    providedInvariants: [],
    createdAt: '2026-01-01T00:00:00.000Z',
  };
}

function makePkg(
  dirName: string,
  fromTo: { from: string | null; to: string },
): DescriptorMigrationPackage {
  return {
    dirName,
    metadata: makeMetadata(fromTo),
    ops: [],
  };
}

describe('runContractSpaceSeedPhase', () => {
  let migrationsDir: string;

  beforeEach(async () => {
    migrationsDir = await mkdtemp(join(tmpdir(), 'cli-cs-seed-'));
  });

  afterEach(async () => {
    await rm(migrationsDir, { recursive: true, force: true });
  });

  it('emits on-disk artifacts on first emit and reports action=updated', async () => {
    const out = await runContractSpaceSeedPhase({
      migrationsDir,
      extensions: [
        {
          id: 'cipherstash',
          contractSpace: {
            contractJson: makeContract(HASH_A, { v: 1 }),
            headRef: { hash: HASH_A, invariants: [] },
            migrations: [],
          },
        },
      ],
    });

    expect(out.seeded).toHaveLength(1);
    const record = out.seeded[0]!;
    expect(record.spaceId).toBe('cipherstash');
    expect(record.action).toBe('updated');
    expect(record.priorHash).toBeNull();
    expect(record.newHash).toBe(HASH_A);
    expect(record.newMigrationDirs).toEqual([]);

    const head = await readContractSpaceHeadRef(migrationsDir, 'cipherstash');
    expect(head?.hash).toBe(HASH_A);
  });

  it('reports action=unchanged on idempotent re-pin', async () => {
    await emitContractSpaceArtifacts(migrationsDir, 'cipherstash', {
      contract: makeContract(HASH_A, { v: 1 }),
      contractDts: '\n',
      headRef: { hash: HASH_A, invariants: [] },
    });

    const out = await runContractSpaceSeedPhase({
      migrationsDir,
      extensions: [
        {
          id: 'cipherstash',
          contractSpace: {
            contractJson: makeContract(HASH_A, { v: 1 }),
            headRef: { hash: HASH_A, invariants: [] },
            migrations: [],
          },
        },
      ],
    });

    expect(out.seeded).toHaveLength(1);
    const record = out.seeded[0]!;
    expect(record.action).toBe('unchanged');
    expect(record.priorHash).toBe(HASH_A);
    expect(record.newHash).toBe(HASH_A);
    expect(record.newMigrationDirs).toEqual([]);
  });

  it('leaves the store snapshot untouched when it already holds the descriptor contract', async () => {
    await emitContractSpaceArtifacts(migrationsDir, 'cipherstash', {
      contract: makeContract(HASH_A, { v: 1 }),
      contractDts: '// first write\n',
      headRef: { hash: HASH_A, invariants: [] },
    });

    await runContractSpaceSeedPhase({
      migrationsDir,
      extensions: [
        {
          id: 'cipherstash',
          contractSpace: {
            contractJson: makeContract(HASH_A, { v: 1 }),
            headRef: { hash: HASH_A, invariants: [] },
            migrations: [],
          },
        },
      ],
    });

    const dts = await readFile(
      join(contractSnapshotDir(migrationsDir, HASH_A), 'contract.d.ts'),
      'utf-8',
    );
    expect(dts).toBe('/* first write */\n');
  });

  it('reports action=updated, listing the snapshot, when only the head snapshot differs from the descriptor', async () => {
    await emitContractSpaceArtifacts(migrationsDir, 'cipherstash', {
      contract: makeContract(HASH_A, { target: 'mysql' }),
      contractDts: '\n',
      headRef: { hash: HASH_A, invariants: [] },
    });

    const out = await runContractSpaceSeedPhase({
      migrationsDir,
      extensions: [
        {
          id: 'cipherstash',
          contractSpace: {
            contractJson: makeContract(HASH_A, { target: 'mariadb' }),
            headRef: { hash: HASH_A, invariants: [] },
            migrations: [],
          },
        },
      ],
    });

    expect(out.seeded).toMatchObject([
      {
        action: 'updated',
        priorHash: HASH_A,
        newHash: HASH_A,
        writtenPaths: [contractSnapshotDir(migrationsDir, HASH_A)],
      },
    ]);
  });

  it('reports action=updated when descriptor hash differs from on-disk head', async () => {
    await emitContractSpaceArtifacts(migrationsDir, 'cipherstash', {
      contract: makeContract(HASH_A, { v: 1 }),
      contractDts: '\n',
      headRef: { hash: HASH_A, invariants: [] },
    });

    const out = await runContractSpaceSeedPhase({
      migrationsDir,
      extensions: [
        {
          id: 'cipherstash',
          contractSpace: {
            contractJson: makeContract(HASH_B, { v: 2 }),
            headRef: { hash: HASH_B, invariants: [] },
            migrations: [],
          },
        },
      ],
    });

    expect(out.seeded).toHaveLength(1);
    const record = out.seeded[0]!;
    expect(record.action).toBe('updated');
    expect(record.priorHash).toBe(HASH_A);
    expect(record.newHash).toBe(HASH_B);

    const head = await readContractSpaceHeadRef(migrationsDir, 'cipherstash');
    expect(head?.hash).toBe(HASH_B);
  });

  describe('over a head ref it cannot read', () => {
    const cipherstash = {
      id: 'cipherstash',
      contractSpace: {
        contractJson: makeContract(HASH_A),
        headRef: { hash: HASH_A, invariants: [] },
        migrations: [],
      },
    };
    const headRefPath = () =>
      join(spaceMigrationDirectory(migrationsDir, 'cipherstash'), 'refs', 'head.json');

    it.each([
      ['not JSON', '{ nope'],
      [
        'a hash that is not a contract hash',
        JSON.stringify({ formatVersion: 1, hash: `sha256:${HASH_A}`, invariants: [] }),
      ],
    ])(
      'writes the head ref again over one that is %s, and reports action=updated',
      async (_, content) => {
        await mkdir(join(spaceMigrationDirectory(migrationsDir, 'cipherstash'), 'refs'), {
          recursive: true,
        });
        await writeFile(headRefPath(), content);

        const out = await runContractSpaceSeedPhase({ migrationsDir, extensions: [cipherstash] });

        expect(out.seeded).toMatchObject([{ action: 'updated', priorHash: null, newHash: HASH_A }]);
        expect(await readContractSpaceHeadRef(migrationsDir, 'cipherstash')).toEqual({
          hash: HASH_A,
          invariants: [],
        });
      },
    );

    it('refuses a head ref in a format version this release does not read', async () => {
      await mkdir(join(spaceMigrationDirectory(migrationsDir, 'cipherstash'), 'refs'), {
        recursive: true,
      });
      await writeFile(
        headRefPath(),
        JSON.stringify({ formatVersion: 2, hash: HASH_A, invariants: [] }),
      );

      await expect(
        runContractSpaceSeedPhase({ migrationsDir, extensions: [cipherstash] }),
      ).rejects.toMatchObject({ code: 'MIGRATION.FORMAT_VERSION_NEWER' });
    });
  });

  it('materialises every descriptor-shipped migration package not yet on disk', async () => {
    const out = await runContractSpaceSeedPhase({
      migrationsDir,
      extensions: [
        {
          id: 'cipherstash',
          contractSpace: {
            contractJson: makeContract(HASH_A, { v: 1 }),
            headRef: { hash: HASH_A, invariants: [] },
            migrations: [makePkg('20260101T0000_init', { from: null, to: HASH_A })],
          },
        },
      ],
    });

    const record = out.seeded[0]!;
    expect(record.newMigrationDirs).toEqual(['20260101T0000_init']);

    const manifest = JSON.parse(
      await readFile(
        join(
          spaceMigrationDirectory(migrationsDir, 'cipherstash'),
          '20260101T0000_init',
          'migration.json',
        ),
        'utf-8',
      ),
    );
    expect(manifest.to).toBe(HASH_A);
  });

  it('skips packages already on disk and only emits the missing ones', async () => {
    // Pre-existing first migration.
    const existingDir = join(migrationsDir, 'cipherstash', '20260101T0000_init');
    await mkdir(existingDir, { recursive: true });
    await writeFile(join(existingDir, 'migration.json'), '{}');

    const out = await runContractSpaceSeedPhase({
      migrationsDir,
      extensions: [
        {
          id: 'cipherstash',
          contractSpace: {
            contractJson: makeContract(HASH_B, { v: 1 }),
            headRef: { hash: HASH_B, invariants: [] },
            migrations: [
              makePkg('20260101T0000_init', { from: null, to: HASH_A }),
              makePkg('20260201T0000_bump', { from: HASH_A, to: HASH_B }),
            ],
          },
        },
      ],
    });

    const record = out.seeded[0]!;
    expect(record.newMigrationDirs).toEqual(['20260201T0000_bump']);
    // Pre-existing manifest is left untouched.
    const manifest = await readFile(join(existingDir, 'migration.json'), 'utf-8');
    expect(manifest).toBe('{}');
  });

  it('reports action=updated when artifacts unchanged but new migration packages were materialised', async () => {
    // Pre-emit artifacts at HASH_A so on-disk head matches descriptor.
    await emitContractSpaceArtifacts(migrationsDir, 'cipherstash', {
      contract: makeContract(HASH_A, { v: 1 }),
      contractDts: '\n',
      headRef: { hash: HASH_A, invariants: [] },
    });
    // Descriptor ships a migration package not yet on disk.
    const out = await runContractSpaceSeedPhase({
      migrationsDir,
      extensions: [
        {
          id: 'cipherstash',
          contractSpace: {
            contractJson: makeContract(HASH_A, { v: 1 }),
            headRef: { hash: HASH_A, invariants: [] },
            migrations: [makePkg('20260101T0000_init', { from: null, to: HASH_A })],
          },
        },
      ],
    });

    const record = out.seeded[0]!;
    expect(record.action).toBe('updated');
    expect(record.priorHash).toBe(HASH_A);
    expect(record.newHash).toBe(HASH_A);
    expect(record.newMigrationDirs).toEqual(['20260101T0000_init']);
  });

  describe('the paths it writes', () => {
    function seedAt(hash: string, migrations: readonly DescriptorMigrationPackage[] = []) {
      return runContractSpaceSeedPhase({
        migrationsDir,
        extensions: [
          {
            id: 'cipherstash',
            contractSpace: {
              contractJson: makeContract(hash, { v: hash }),
              headRef: { hash, invariants: [] },
              migrations,
            },
          },
        ],
      });
    }
    const headPath = () => join(migrationsDir, 'cipherstash', 'refs', 'head.json');

    it('lists the snapshot, the head ref and each new migration on a first seed', async () => {
      const out = await seedAt(HASH_A, [makePkg('20260101T0000_init', { from: null, to: HASH_A })]);

      expect(out.seeded[0]?.writtenPaths).toEqual([
        contractSnapshotDir(migrationsDir, HASH_A),
        headPath(),
        join(migrationsDir, 'cipherstash', '20260101T0000_init'),
      ]);
    });

    it('lists nothing when every file already holds the pack', async () => {
      await seedAt(HASH_A, [makePkg('20260101T0000_init', { from: null, to: HASH_A })]);

      const out = await seedAt(HASH_A, [makePkg('20260101T0000_init', { from: null, to: HASH_A })]);

      expect(out.seeded[0]?.writtenPaths).toEqual([]);
    });

    it('lists the head ref when it moves the head back to an older installed pack', async () => {
      await seedAt(HASH_A);
      await seedAt(HASH_B);

      const out = await seedAt(HASH_A);

      expect(out.seeded[0]).toMatchObject({
        priorHash: HASH_B,
        newHash: HASH_A,
        writtenPaths: [headPath()],
      });
    });
  });

  it('writes nothing once cancelled', async () => {
    await expect(
      runContractSpaceSeedPhase({
        migrationsDir,
        signal: AbortSignal.abort(),
        extensions: [
          {
            id: 'cipherstash',
            contractSpace: {
              contractJson: makeContract(HASH_A),
              headRef: { hash: HASH_A, invariants: [] },
              migrations: [],
            },
          },
        ],
      }),
    ).rejects.toSatisfy((error: unknown) => error instanceof Error && error.name === 'AbortError');
    expect(await readdir(migrationsDir)).toEqual([]);
  });

  it('skips extensions without a contractSpace (codec-only packs)', async () => {
    const out = await runContractSpaceSeedPhase({
      migrationsDir,
      extensions: [{ id: 'codec-only' }],
    });
    expect(out.seeded).toEqual([]);
  });

  it('orders per-space output deterministically (alphabetical by spaceId)', async () => {
    const out = await runContractSpaceSeedPhase({
      migrationsDir,
      extensions: [
        {
          id: 'zeta',
          contractSpace: {
            contractJson: makeContract(HASH_A, { v: 1 }),
            headRef: { hash: HASH_A, invariants: [] },
            migrations: [],
          },
        },
        {
          id: 'alpha',
          contractSpace: {
            contractJson: makeContract(HASH_B, { v: 1 }),
            headRef: { hash: HASH_B, invariants: [] },
            migrations: [],
          },
        },
      ],
    });

    expect(out.seeded.map((r) => r.spaceId)).toEqual(['alpha', 'zeta']);
  });

  describe('the contracts the migrations end at', () => {
    const HASH_C = 'c'.repeat(64);

    function shippedPkg(
      dirName: string,
      fromTo: { from: string | null; to: string },
      endContractJson: unknown,
    ): DescriptorMigrationPackage {
      const metadata = { ...makeMetadata(fromTo), migrationHash: '' };
      return {
        dirName,
        metadata: { ...metadata, migrationHash: computeMigrationHash(metadata, []) },
        ops: [],
        endContractJson,
      };
    }

    const vectors = {
      id: 'vectors',
      contractSpace: {
        contractJson: makeContract(HASH_C, { v: 3 }),
        headRef: { hash: HASH_C, invariants: [] },
        migrations: [
          shippedPkg('20260101T0000_baseline', { from: null, to: HASH_A }, makeContract(HASH_A)),
          shippedPkg('20260102T0000_upgrade', { from: HASH_A, to: HASH_B }, makeContract(HASH_B)),
          shippedPkg('20260103T0000_head', { from: HASH_B, to: HASH_C }, makeContract(HASH_C)),
        ],
      },
    };

    it('writes the snapshot of each contract a migration ends at, and lists each', async () => {
      const out = await runContractSpaceSeedPhase({ migrationsDir, extensions: [vectors] });

      const spaceDir = spaceMigrationDirectory(migrationsDir, 'vectors');
      expect(out.seeded).toEqual([
        {
          spaceId: 'vectors',
          action: 'updated',
          priorHash: null,
          newHash: HASH_C,
          newMigrationDirs: [
            '20260101T0000_baseline',
            '20260102T0000_upgrade',
            '20260103T0000_head',
          ],
          writtenPaths: [
            contractSnapshotDir(migrationsDir, HASH_C),
            join(spaceDir, 'refs', 'head.json'),
            contractSnapshotDir(migrationsDir, HASH_A),
            contractSnapshotDir(migrationsDir, HASH_B),
            join(spaceDir, '20260101T0000_baseline'),
            join(spaceDir, '20260102T0000_upgrade'),
            join(spaceDir, '20260103T0000_head'),
          ],
        },
      ]);
    });

    it('gives each migration read back from the project the contract it ends at', async () => {
      await runContractSpaceSeedPhase({ migrationsDir, extensions: [vectors] });

      const spaceDir = spaceMigrationDirectory(migrationsDir, 'vectors');
      const read = await Promise.all(
        vectors.contractSpace.migrations.map((pkg) =>
          readMigrationPackage(join(spaceDir, pkg.dirName), { migrationsDir }),
        ),
      );
      expect(read.map((pkg) => [pkg.dirName, pkg.endContractJson])).toEqual([
        ['20260101T0000_baseline', makeContract(HASH_A)],
        ['20260102T0000_upgrade', makeContract(HASH_B)],
        ['20260103T0000_head', makeContract(HASH_C, { v: 3 })],
      ]);
    });

    it('writes a missing snapshot into a project that already holds the migrations, and keeps one present', async () => {
      await runContractSpaceSeedPhase({ migrationsDir, extensions: [vectors] });
      await rm(contractSnapshotDir(migrationsDir, HASH_A), { recursive: true });
      await writeFile(
        join(contractSnapshotDir(migrationsDir, HASH_B), 'contract.d.ts'),
        '/* kept */\n',
      );

      const out = await runContractSpaceSeedPhase({ migrationsDir, extensions: [vectors] });

      expect(out.seeded).toMatchObject([
        { action: 'updated', writtenPaths: [contractSnapshotDir(migrationsDir, HASH_A)] },
      ]);
      expect(
        await readFile(join(contractSnapshotDir(migrationsDir, HASH_B), 'contract.d.ts'), 'utf-8'),
      ).toBe('/* kept */\n');
    });
  });
});

describe('runContractSpaceSeedPhase and pinned folders of spaces the project no longer has', () => {
  let migrationsDir: string;

  beforeEach(async () => {
    migrationsDir = await mkdtemp(join(tmpdir(), 'cli-cs-seed-remove-'));
  });

  afterEach(async () => {
    await rm(migrationsDir, { recursive: true, force: true });
  });

  async function pinnedFolder(spaceId: string): Promise<void> {
    await emitContractSpaceArtifacts(migrationsDir, spaceId, {
      contract: makeContract(HASH_A),
      contractDts: 'export {};',
      headRef: { hash: HASH_A, invariants: [] },
    });
  }

  const configured = {
    id: 'cipherstash',
    contractSpace: {
      contractJson: makeContract(HASH_B),
      headRef: { hash: HASH_B, invariants: [] },
      migrations: [],
    },
  };

  it('removes the pinned folder of a space no configured extension has, and keeps the snapshot store', async () => {
    await pinnedFolder('pgvector');

    const out = await runContractSpaceSeedPhase({ migrationsDir, extensions: [configured] });

    expect({
      removed: out.removed,
      notRemoved: out.notRemoved,
      folders: (await readdir(migrationsDir)).sort(),
    }).toEqual({
      removed: [{ spaceId: 'pgvector', path: spaceMigrationDirectory(migrationsDir, 'pgvector') }],
      notRemoved: [],
      folders: ['cipherstash', 'snapshots'],
    });
  });

  it('removes the pinned folder of a configured extension that no longer has a contract space', async () => {
    await pinnedFolder('citext');

    const out = await runContractSpaceSeedPhase({
      migrationsDir,
      extensions: [{ id: 'citext' }],
    });

    expect(out.removed.map(({ spaceId }) => spaceId)).toEqual(['citext']);
  });

  it('never removes a folder without a head ref, the application space, or a migration folder', async () => {
    await mkdir(join(migrationsDir, 'seeds'), { recursive: true });
    await writeFile(join(migrationsDir, 'seeds', 'data.sql'), 'select 1;');
    await mkdir(join(migrationsDir, 'app', 'refs'), { recursive: true });
    await writeFile(join(migrationsDir, 'app', 'refs', 'head.json'), '{}');

    const out = await runContractSpaceSeedPhase({ migrationsDir, extensions: [] });

    expect({ removed: out.removed, folders: (await readdir(migrationsDir)).sort() }).toEqual({
      removed: [],
      folders: ['app', 'seeds'],
    });
  });
});

describe('runContractSpaceSeedPhase when removing a pinned folder fails part way', () => {
  let migrationsDir: string;

  beforeEach(async () => {
    migrationsDir = await mkdtemp(join(tmpdir(), 'cli-cs-seed-partial-'));
    await emitContractSpaceArtifacts(migrationsDir, 'pgvector', {
      contract: makeContract(HASH_A),
      contractDts: 'export {};',
      headRef: { hash: HASH_A, invariants: [] },
    });
    const locked = join(migrationsDir, 'pgvector', 'locked');
    await mkdir(locked);
    await writeFile(join(locked, 'kept.json'), '{}');
    await chmod(locked, 0o500);
  });

  afterEach(async () => {
    for (const name of await readdir(migrationsDir)) {
      const locked = join(migrationsDir, name, 'locked');
      await chmod(locked, 0o700).catch(() => undefined);
    }
    await rm(migrationsDir, { recursive: true, force: true });
  });

  it('takes the folder out of the loader view at once, reports what is left, and finishes on the next run', async () => {
    const first = await runContractSpaceSeedPhase({ migrationsDir, extensions: [] });
    const afterFirst = (await readdir(migrationsDir)).sort();
    const hidden = afterFirst.find((name) => name.startsWith('.removing-pgvector-'));
    await chmod(join(migrationsDir, hidden ?? 'missing', 'locked'), 0o700);
    const second = await runContractSpaceSeedPhase({ migrationsDir, extensions: [] });

    expect({
      removed: first.removed.map(({ spaceId }) => spaceId),
      notRemoved: first.notRemoved.map(({ spaceId, path }) => ({ spaceId, path })),
      spaces: await listContractSpaceDirectories(migrationsDir),
      secondNotRemoved: second.notRemoved,
      left: (await readdir(migrationsDir)).sort(),
    }).toEqual({
      removed: ['pgvector'],
      notRemoved: [{ spaceId: 'pgvector', path: join(migrationsDir, hidden ?? 'missing') }],
      spaces: [],
      secondNotRemoved: [],
      left: ['snapshots'],
    });
  });
});
