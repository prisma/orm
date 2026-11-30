import { readdirSync, readFileSync } from 'node:fs';
import { loadContractSpaceAggregate } from '@internal/migration-tools/aggregate';
import { readContractSnapshotJson } from '@internal/migration-tools/contract-snapshot-store';
import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { join } from 'pathe';
import { afterAll, describe, expect, it } from 'vitest';
import { runScript as runContractHashInputsScript } from '../contract-hash-inputs/test-helpers';
import { copyFixture, fixturesDir, readTree, removeWorkDirs, writeFile } from './test-helpers';

afterAll(removeWorkDirs);

const CONTRACT = 'app/src/prisma/contract.json';

const UPGRADED_BY_HAND = [
  CONTRACT,
  'app/migrations/app/20260601T1347_contract_hash_advance/migration.json',
  'app/migrations/app/refs/production.json',
  'app/migrations/snapshots/269d0430c7c70fa502e75feb52d9219c0339daa041c6cc9fb4ecb5ad8d0373b6/contract.json',
];

function mixedProject(): string {
  const root = copyFixture('before');
  for (const path of UPGRADED_BY_HAND) {
    writeFile(root, path, readFileSync(join(fixturesDir, 'after', path), 'utf8'));
  }
  return root;
}

const projects = {
  'whose every file a release candidate wrote': () => copyFixture('before'),
  'that holds files in both format versions': mixedProject,
  'whose every file the format script upgraded': () => copyFixture('after'),
};

function refusalOf(read: () => unknown): string | undefined {
  try {
    read();
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

function readContract(root: string): unknown {
  return JSON.parse(readFileSync(join(root, CONTRACT), 'utf8'));
}

function afterContractHashScript(root: string): string {
  const run = runContractHashInputsScript(join(root, 'app'), 'app');
  expect(run.status).toBe(0);
  return root;
}

/** How many of the project's stored files name their format version, and how many do not. */
function formatVersions(root: string) {
  const stored = Object.entries(readTree(root)).filter(
    ([path]) =>
      (path.includes('/src/') && path.endsWith('/contract.json')) ||
      (path.includes('/migrations/') &&
        (path.endsWith('/contract.json') ||
          path.endsWith('/migration.json') ||
          (path.includes('/refs/') && path.endsWith('.json')))),
  );
  const named = stored.filter(([, text]) => Object.hasOwn(JSON.parse(text), 'formatVersion'));
  return { named: named.length, unnamed: stored.length - named.length };
}

async function loaded(root: string) {
  const serializer = new PostgresContractSerializer();
  const migrationsDir = join(root, 'app/migrations');
  const appContract = serializer.deserializeContract(readContract(root));
  const aggregate = await loadContractSpaceAggregate({
    migrationsDir,
    deserializeContract: (raw) => serializer.deserializeContract(raw),
    appContract,
  });
  const snapshotHashes = readdirSync(join(migrationsDir, 'snapshots')).sort();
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

describe.each(Object.entries(projects))('a project %s', (_name, project) => {
  it('has a contract this release refuses as written by an earlier release', () => {
    const contract = readContract(project());
    expect(refusalOf(() => new PostgresContractSerializer().deserializeContract(contract))).toEqual(
      expect.stringContaining(
        'This contract was written by an earlier release of Prisma, in a format this release no longer reads. Prisma includes a tool that brings your stored contracts up to date. How to run it: https://docs.prisma.io/docs/orm/v8/reference/error-reference#CONTRACT.VALIDATION_FAILED',
      ),
    );
  });
});

describe('after the contract hash script', () => {
  it('leaves each file in the format version it had, so the projects below still differ in format version', () => {
    const counts = (root: string) => {
      const { named, unnamed } = formatVersions(root);
      return { named: named > 0, unnamed: unnamed > 0 };
    };
    expect({
      releaseCandidate: counts(afterContractHashScript(copyFixture('before'))),
      mixed: counts(afterContractHashScript(mixedProject())),
      upgraded: counts(afterContractHashScript(copyFixture('after'))),
    }).toEqual({
      releaseCandidate: { named: false, unnamed: true },
      mixed: { named: true, unnamed: true },
      upgraded: { named: true, unnamed: false },
    });
  });

  it('a project whose every file a release candidate wrote loads as the same project as one whose every file the format script upgraded', async () => {
    expect(await loaded(afterContractHashScript(copyFixture('before')))).toEqual(
      await loaded(afterContractHashScript(copyFixture('after'))),
    );
  });

  it('a project that holds files in both format versions loads as the same project as one whose every file the format script upgraded', async () => {
    const mixed = await loaded(afterContractHashScript(mixedProject()));
    expect(mixed).toEqual(await loaded(afterContractHashScript(copyFixture('after'))));
    expect({
      packages: mixed.packages.length > 0,
      snapshots: mixed.snapshots.length > 0,
    }).toEqual({ packages: true, snapshots: true });
  });

  it('loading the project leaves every file as it was', async () => {
    const root = afterContractHashScript(mixedProject());
    const before = readTree(root);
    await loaded(root);
    expect(readTree(root)).toEqual(before);
  });
});
