import { spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { computeStorageHash } from '@internal/contract/hashing';
import { computeExecutionHash } from '@internal/contract/test';
import { verifyMigrationHash } from '@internal/migration-tools/migration-reading';
import { normalizeMongoStorage } from '@internal/mongo-contract/normal-form';
import { normalizeSqlStorage } from '@internal/sql-contract/normal-form';
import { dirname, join, relative } from 'pathe';
import { afterEach, describe, expect, it } from 'vitest';

const SCRIPT_PATHS = {
  app: 'skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.28-to-8.0.0-rc.29/scripts/unbound-namespace-id/unbound-namespace-id.ts',
  extension:
    'skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.28-to-8.0.0-rc.29/scripts/unbound-namespace-id/unbound-namespace-id.ts',
} as const;

type Audience = keyof typeof SCRIPT_PATHS;
type Tree = Record<string, string>;

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '../../../../..');
const fixturesDir = join(here, 'fixtures');
const projects = ['mongo-app', 'mysql-app', 'postgres-app'] as const;
const workDirs: string[] = [];

afterEach(() => {
  for (const dir of workDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function readTree(root: string, dir = root): Tree {
  const files: Tree = {};
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) Object.assign(files, readTree(root, path));
    else if (entry.isFile()) files[relative(root, path)] = readFileSync(path, 'utf8');
  }
  return Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

function copyFixture(side: 'before' | 'after', project: string): string {
  const root = mkdtempSync(join(tmpdir(), 'unbound-namespace-id-'));
  workDirs.push(root);
  cpSync(join(fixturesDir, side, project), root, { recursive: true });
  return root;
}

function runScript(root: string, audience: Audience = 'app') {
  const result = spawnSync(process.execPath, [join(repoRoot, SCRIPT_PATHS[audience]), root], {
    encoding: 'utf8',
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function contractPaths(tree: Tree): string[] {
  return Object.keys(tree).filter((path) => {
    if (!path.endsWith('.json')) return false;
    const value = JSON.parse(tree[path] ?? '');
    return typeof value.targetFamily === 'string' && typeof value.storage === 'object';
  });
}

function hashesOfContent(text: string) {
  const contract = JSON.parse(text);
  const { storageHash: _storageHash, ...storage } = contract.storage;
  const normalizeStorage =
    contract.targetFamily === 'mongo' ? normalizeMongoStorage : normalizeSqlStorage;
  const execution =
    contract.execution === undefined
      ? undefined
      : (() => {
          const { executionHash: _executionHash, ...rest } = contract.execution;
          return computeExecutionHash({ execution: rest });
        })();
  return {
    storage: computeStorageHash({ storage, normalizeStorage }),
    execution,
    storedStorage: contract.storage.storageHash,
    storedExecution: contract.execution?.executionHash,
  };
}

describe('the unbound-namespace-id script', () => {
  it.each(projects)('upgrades %s to the after fixture', (project) => {
    const root = copyFixture('before', project);

    const run = runScript(root);

    expect({ status: run.status, stderr: run.stderr }).toEqual({ status: 0, stderr: '' });
    expect(readTree(root)).toEqual(readTree(join(fixturesDir, 'after', project)));
  });

  it.each(projects)(
    'leaves %s with no __unbound__, and every contract with the hashes Prisma computes from its content',
    (project) => {
      const tree = readTree(join(fixturesDir, 'after', project));
      const paths = contractPaths(tree);

      expect(paths.length).toBeGreaterThan(0);
      expect(Object.keys(tree).filter((path) => tree[path]?.includes('__unbound__'))).toEqual([]);
      for (const path of paths) {
        const hashes = hashesOfContent(tree[path] ?? '');
        expect({ path, stored: hashes.storedStorage, execution: hashes.storedExecution }).toEqual({
          path,
          stored: hashes.storage,
          execution: hashes.execution,
        });
        const snapshot = /snapshots\/([0-9a-f]{64})\/contract\.json$/.exec(path);
        if (snapshot) expect(snapshot[1]).toBe(hashes.storage);
      }
    },
  );

  it.each(projects)('gives every migration of %s a migrationHash that verifies', (project) => {
    const tree = readTree(join(fixturesDir, 'after', project));
    const migrations = Object.keys(tree).filter((path) => path.endsWith('/migration.json'));

    expect(migrations.length).toBeGreaterThan(0);
    for (const path of migrations) {
      const metadata = JSON.parse(tree[path] ?? '');
      const ops = JSON.parse(tree[join(dirname(path), 'ops.json')] ?? '');
      expect({
        path,
        ok: verifyMigrationHash({ dirName: dirname(path), metadata, ops }).ok,
      }).toEqual({
        path,
        ok: true,
      });
    }
  });

  it('points every migration and ref at a snapshot the project has', () => {
    for (const project of projects) {
      const tree = readTree(join(fixturesDir, 'after', project));
      const snapshots = new Set(
        Object.keys(tree)
          .map((path) => /snapshots\/([0-9a-f]{64})\//.exec(path)?.[1])
          .filter((hash) => hash !== undefined),
      );
      const named = Object.entries(tree)
        .filter(([path]) => path.startsWith('migrations/app/') && path.endsWith('.json'))
        .flatMap(([, text]) => {
          const value = JSON.parse(text);
          return [value.from, value.to, value.hash].filter(
            (hash): hash is string => typeof hash === 'string' && /^[0-9a-f]{64}$/.test(hash),
          );
        });
      expect(named.filter((hash) => !snapshots.has(hash))).toEqual([]);
    }
  });

  it('writes the extension copy the same as the app copy', () => {
    expect(readFileSync(join(repoRoot, SCRIPT_PATHS.extension), 'utf8')).toBe(
      readFileSync(join(repoRoot, SCRIPT_PATHS.app), 'utf8'),
    );
  });

  it.each(projects)('changes nothing in %s when it runs again', (project) => {
    const root = copyFixture('after', project);

    const run = runScript(root);

    expect({ status: run.status, stdout: run.stdout }).toEqual({
      status: 0,
      stdout: 'No file holds the namespace id "__unbound__"; nothing changed.\n',
    });
    expect(readTree(root)).toEqual(readTree(join(fixturesDir, 'after', project)));
  });

  it('finishes a run that stopped after it rewrote the snapshots and before it renamed their directories', () => {
    const root = copyFixture('before', 'mysql-app');
    const before = readTree(join(fixturesDir, 'before', 'mysql-app'));
    const after = readTree(join(fixturesDir, 'after', 'mysql-app'));
    const renames = new Map<string, string>();
    for (const path of Object.keys(before).filter((path) => path.endsWith('/migration.json'))) {
      const old = JSON.parse(before[path] ?? '{}');
      const next = JSON.parse(after[path] ?? '{}');
      for (const field of ['from', 'to'] as const)
        if (typeof old[field] === 'string' && old[field] !== next[field])
          renames.set(old[field], next[field]);
    }
    expect(renames.size).toBeGreaterThan(0);
    for (const [oldHash, newHash] of renames)
      for (const file of ['contract.json', 'contract.d.ts'])
        writeFileSync(
          join(root, 'migrations/snapshots', oldHash, file),
          after[`migrations/snapshots/${newHash}/${file}`] ?? '',
        );

    const run = runScript(root);

    expect({ status: run.status, stderr: run.stderr }).toEqual({ status: 0, stderr: '' });
    expect(readTree(root)).toEqual(after);
  });

  it('rewrites a ref whose name has a slash, stored in a folder under refs', () => {
    const root = copyFixture('before', 'mysql-app');
    const migration = 'migrations/app/20261023T0559_init/migration.json';
    const oldHash: string = JSON.parse(readFileSync(join(root, migration), 'utf8')).to;
    const newHash: string = JSON.parse(
      readFileSync(join(fixturesDir, 'after', 'mysql-app', migration), 'utf8'),
    ).to;
    mkdirSync(join(root, 'migrations/app/refs/env'), { recursive: true });
    writeFileSync(
      join(root, 'migrations/app/refs/env/production.json'),
      `${JSON.stringify({ formatVersion: 1, hash: oldHash, invariants: [] }, null, 2)}\n`,
    );

    const run = runScript(root);

    expect(run.status).toBe(0);
    expect(
      JSON.parse(readFileSync(join(root, 'migrations/app/refs/env/production.json'), 'utf8')).hash,
    ).toBe(newHash);
  });

  it('changes no file, and names the contract, when a stored hash is not the hash of its content', () => {
    const root = copyFixture('before', 'mysql-app');
    const path = join(root, 'src/prisma/contract.json');
    const contract = JSON.parse(readFileSync(path, 'utf8'));
    const tables = contract.storage.namespaces.__unbound__.entries.table;
    const column = Object.values<{ nullable: boolean }>(
      Object.values<{ columns: Record<string, { nullable: boolean }> }>(tables)[0]?.columns ?? {},
    )[0];
    if (column === undefined) throw new Error('the fixture has no column');
    column.nullable = !column.nullable;
    writeFileSync(path, JSON.stringify(contract, null, 2));
    const before = readTree(root);

    const run = runScript(root);

    expect(run.status).toBe(1);
    expect(run.stderr).toContain(
      'src/prisma/contract.json: its storage hash is not the hash of its content',
    );
    expect(readTree(root)).toEqual(before);
  });

  it('changes no file when a contract holds __unbound__ somewhere other than a namespace id', () => {
    const root = copyFixture('before', 'mongo-app');
    const contract = JSON.parse(readFileSync(join(root, 'src/contract.json'), 'utf8'));
    contract.meta = { label: '__unbound__' };
    writeFileSync(join(root, 'src/contract.json'), JSON.stringify(contract, null, 2));
    const before = readTree(root);

    const run = runScript(root);

    expect(run.status).toBe(1);
    expect(run.stderr).toContain(
      'src/contract.json: holds "__unbound__" somewhere other than a namespace id',
    );
    expect(readTree(root)).toEqual(before);
  });

  describe("on an extension's migrations whose contract the project has no snapshot of", () => {
    const POSTGIS = 'migrations/postgis';
    const UNCHANGED = 'c8b738c6ac989804dc38bbf1cafb83394dc63a63fd30fd6c5938c1cd436d61cd';
    const REMOVED_HEADING =
      'Removed, for `prisma contract emit` to write again from the upgraded extension:';

    function withoutSnapshot(hash: string): string {
      const root = copyFixture('before', 'postgres-app');
      rmSync(join(root, 'migrations/snapshots', hash), { recursive: true });
      return root;
    }

    function afterWithout(dirs: readonly string[]) {
      const after = readTree(join(fixturesDir, 'after', 'postgres-app'));
      return Object.fromEntries(
        Object.entries(after).filter(([path]) => !dirs.some((dir) => path.startsWith(`${dir}/`))),
      );
    }

    it('removes the migrations that name it, whether or not their hashes change, and succeeds', () => {
      const root = withoutSnapshot(UNCHANGED);
      const removed = [
        `${POSTGIS}/20261029T1342_create_postgis_extension`,
        `${POSTGIS}/20261029T1342_declare_postgis_extension`,
        `${POSTGIS}/20261106T1036_find_postgis_on_search_path`,
      ];

      const run = runScript(root);

      expect({ status: run.status, stderr: run.stderr }).toEqual({ status: 0, stderr: '' });
      expect(run.stdout).toContain(
        [REMOVED_HEADING, ...removed.map((dir) => `  ${dir}/`)].join('\n'),
      );
      expect(readTree(root)).toEqual(
        afterWithout([...removed, `migrations/snapshots/${UNCHANGED}`]),
      );
      expect(runScript(root)).toEqual({
        status: 0,
        stdout: 'No file holds the namespace id "__unbound__"; nothing changed.\n',
        stderr: '',
      });
    });

    it("reports, and keeps, a migration with no migration.ts outside an extension's folder of the project", () => {
      const root = withoutSnapshot(UNCHANGED);
      const moved = 'migrations/20261029T1342_create_postgis_extension';
      renameSync(join(root, POSTGIS, '20261029T1342_create_postgis_extension'), join(root, moved));
      cpSync(join(root, POSTGIS, 'refs'), join(root, 'migrations/refs'), { recursive: true });

      const run = runScript(root);

      expect(run.status).toBe(1);
      expect(run.stderr).toContain(`${moved}/migration.json: its "to", ${UNCHANGED}`);
      expect(readdirSync(join(root, moved)).sort()).toEqual(['migration.json', 'ops.json']);
    });

    it("leaves the extension's head ref to the emit, which writes it again, and succeeds", () => {
      const root = copyFixture('before', 'postgres-app');
      const headRefPath = join(root, POSTGIS, 'refs/head.json');
      const headRef = `${JSON.stringify({ formatVersion: 1, hash: 'e'.repeat(64), invariants: [] }, null, 2)}\n`;
      writeFileSync(headRefPath, headRef);

      const run = runScript(root);

      expect({ status: run.status, stderr: run.stderr }).toEqual({ status: 0, stderr: '' });
      expect(readFileSync(headRefPath, 'utf8')).toBe(headRef);
    });
  });

  it('upgrades the rest, and names a migration whose hash no contract of the project has', () => {
    const root = copyFixture('before', 'mysql-app');
    const firstMigration = 'migrations/app/20261023T0559_init';
    const metadata = JSON.parse(readFileSync(join(root, firstMigration, 'migration.json'), 'utf8'));
    rmSync(join(root, 'migrations/snapshots', metadata.to), { recursive: true });

    rmSync(join(root, firstMigration, 'migration.ts'));

    const run = runScript(root);

    expect(run.status).toBe(1);
    expect(run.stderr).toContain(`${firstMigration}/migration.json: its "to", ${metadata.to}`);
    expect(readTree(root)['src/prisma/contract.json']).toBe(
      readTree(join(fixturesDir, 'after', 'mysql-app'))['src/prisma/contract.json'],
    );
  });
});
