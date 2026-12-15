import { cp, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { convertContractDocument } from '@internal/contract/format-version';
import type { Contract } from '@internal/contract/types';
import { dirname, join } from 'pathe';
import { afterEach, describe, expect, it } from 'vitest';
import { loadContractSpaceAggregate } from '../../src/aggregate/loader';
import { readContractSnapshotJson } from '../../src/contract-snapshot-store';

/**
 * One project, stored twice. In `upgraded`, every contract, snapshot, `migration.json` and ref names its format version. In `mixed`, one `migration.json`, one ref and one snapshot do, and the other files are as a release candidate wrote them, without it. Both hold the same hashes.
 */
const fixtures = join(dirname(fileURLToPath(import.meta.url)), '../fixtures/mixed-format-versions');

// Stands in for a family's deserializer, which reads the format version the same way before it validates.
const deserialize = (raw: unknown): Contract => convertContractDocument(raw) as unknown as Contract;

const workDirs: string[] = [];

afterEach(async () => {
  await Promise.all(workDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function copyOf(name: 'upgraded' | 'mixed'): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'mixed-format-versions-'));
  workDirs.push(root);
  await cp(join(fixtures, name), root, { recursive: true });
  return root;
}

async function treeOf(root: string): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  for (const path of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (!path.isFile()) continue;
    const full = join(path.parentPath, path.name);
    files[full.slice(root.length)] = await readFile(full, 'utf8');
  }
  return files;
}

async function loaded(root: string) {
  const migrationsDir = join(root, 'migrations');
  const appContract = deserialize(JSON.parse(await readFile(join(root, 'contract.json'), 'utf8')));
  const aggregate = await loadContractSpaceAggregate({
    migrationsDir,
    deserializeContract: deserialize,
    appContract,
  });
  const snapshotHashes = (await readdir(join(migrationsDir, 'snapshots'))).sort();
  const project = {
    appContract,
    packages: aggregate.app.packages,
    refs: aggregate.app.refs,
    edges: [...aggregate.app.graph().migrationByHash.keys()].sort(),
    violations: aggregate.checkIntegrity(),
    snapshots: await Promise.all(
      snapshotHashes.map((hash) => readContractSnapshotJson(migrationsDir, hash)),
    ),
  };
  return JSON.parse(JSON.stringify(project).replaceAll(root, '<project>'));
}

describe('a project whose stored files are in both format versions', () => {
  it('loads as the same project as one whose every file names its format version', async () => {
    const mixed = await loaded(await copyOf('mixed'));

    expect(mixed).toEqual(await loaded(await copyOf('upgraded')));
    expect({
      packages: mixed.packages.length,
      snapshots: mixed.snapshots.length,
      violations: mixed.violations,
    }).toEqual({ packages: 3, snapshots: 3, violations: [] });
  });

  it('is left on disk as it was', async () => {
    const root = await copyOf('mixed');
    const before = await treeOf(root);
    await loaded(root);

    expect(await treeOf(root)).toEqual(before);
  });
});
