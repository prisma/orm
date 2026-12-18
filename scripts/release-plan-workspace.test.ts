import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  parseVersion,
  type ReleasePlan,
  rootVersionOfRelease,
} from '../packages/0-shared/publish-surface/src/release-plan.ts';
import { releaseTagsFor } from './publish-packages-utils.mjs';
import {
  formatPlanTable,
  PUBLISHED_DIR,
  planWorkspace,
  planWorkspaceThrough,
  RELEASE_VERSIONS_PATH,
  readPublishedManifests,
  releaseOfRootVersion,
} from './release-plan-workspace.ts';
import { releaseVersionsFile, rewriteManifestByPlan } from './set-version-utils.ts';

const rootDir = dirname(dirname(fileURLToPath(import.meta.url)));
const rootVersion: string = JSON.parse(
  readFileSync(join(rootDir, 'package.json'), 'utf-8'),
).version;
const SCOPE = '@prisma/orm-';

function printed(...args: string[]): string {
  return execFileSync(
    process.execPath,
    [join(rootDir, 'scripts', 'print-release-plan.ts'), ...args],
    {
      encoding: 'utf-8',
    },
  );
}

/** A table with its column padding collapsed, so a change of width alone does not fail the comparison. */
function rows(table: string): string[] {
  return table
    .trim()
    .split('\n')
    .map((row) => row.trim().replace(/ {2,}/g, '  '));
}

function expectation(name: string): string {
  return readFileSync(join(rootDir, 'scripts', 'fixtures', 'release-plan', name), 'utf-8');
}

describe('print-release-plan', () => {
  it('prints for the root version the committed expectation on the release candidates, and the plan the manifests hold after them', () => {
    assert.deepEqual(
      rows(printed()),
      rows(
        releaseOfRootVersion(rootVersion).line === 'release-candidates'
          ? expectation('root.txt').replaceAll('<root>', rootVersion)
          : formatPlanTable(planWorkspace(rootDir, rootVersion)),
      ),
    );
  });

  for (const version of ['8.0.1', '8.1.0']) {
    it(`prints the committed expectation for ${version}`, () => {
      assert.deepEqual(rows(printed(version)), rows(expectation(`${version}.txt`)));
    });
  }
});

describe('the plan for the root version', () => {
  const plan = planWorkspace(rootDir, rootVersion);

  it('is what every committed published manifest holds: its version and each specifier on ours', () => {
    for (const manifest of readPublishedManifests(rootDir).values()) {
      const planned = plan[manifest.name];
      assert.ok(planned, `no plan for ${manifest.name}`);
      assert.equal(manifest.version, planned.version, manifest.name);
      const peers = Object.entries(manifest.peerDependencies ?? {}).filter(([peer]) =>
        peer.startsWith(SCOPE),
      );
      assert.deepEqual(
        Object.fromEntries(peers),
        Object.fromEntries(
          Object.entries(planned.ranges).map(([named, range]) => [named, `workspace:${range}`]),
        ),
        manifest.name,
      );
    }
  });

  it('is what the CLI records for init: each published package at its planned version', () => {
    assert.equal(
      readFileSync(join(rootDir, RELEASE_VERSIONS_PATH), 'utf-8'),
      releaseVersionsFile(plan),
      `${RELEASE_VERSIONS_PATH} is stale: node scripts/set-version.ts ${rootVersion} rewrites it`,
    );
  });

  it('publishes on the 8.0.0 release candidates exactly what one version for all did: every package at the root version, exact ranges, tag latest', () => {
    if (!/^8\.0\.0-rc\.\d+$/.test(rootVersion)) return;
    for (const manifest of readPublishedManifests(rootDir).values()) {
      const named = Object.keys(manifest.peerDependencies ?? {}).filter((peer) =>
        peer.startsWith(SCOPE),
      );
      assert.deepEqual(plan[manifest.name], {
        version: rootVersion,
        tag: 'latest',
        ranges: Object.fromEntries(named.map((name) => [name, rootVersion])),
      });
    }
  });
});

/** A copy of the root manifest and the published manifests, at the paths the plan reads them from. */
function scratchWorkspace(): string {
  const dir = mkdtempSync(join(tmpdir(), 'release-plan-dry-run-'));
  writeFileSync(join(dir, 'package.json'), readFileSync(join(rootDir, 'package.json'), 'utf-8'));
  for (const rel of readPublishedManifests(rootDir).keys()) {
    mkdirSync(join(dir, rel), { recursive: true });
    writeFileSync(
      join(dir, rel, 'package.json'),
      readFileSync(join(rootDir, rel, 'package.json'), 'utf-8'),
    );
  }
  return dir;
}

/** What `set-version <version>` writes into each published manifest of `dir`. */
function setVersion(dir: string, version: string): void {
  writeVersions(dir, version, planWorkspace(dir, version));
}

/** A copy stamped at `version` from `plan`, as a tree on that release holds it. */
function writeVersions(dir: string, version: string, plan: ReleasePlan): void {
  const rootPath = join(dir, 'package.json');
  writeFileSync(
    rootPath,
    `${JSON.stringify({ ...JSON.parse(readFileSync(rootPath, 'utf-8')), version }, null, 2)}\n`,
  );
  for (const rel of readPublishedManifests(dir).keys()) {
    const path = join(dir, rel, 'package.json');
    const manifest = JSON.parse(readFileSync(path, 'utf-8'));
    rewriteManifestByPlan(manifest, { version, plan });
    writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`);
  }
}

/** Each manifest's version and its peer specifiers on ours as packing publishes them. */
function packed(dir: string): Record<string, { version: string; ranges: Record<string, string> }> {
  return Object.fromEntries(
    [...readPublishedManifests(dir).values()].map((manifest) => [
      manifest.name,
      {
        version: manifest.version,
        ranges: Object.fromEntries(
          Object.entries(manifest.peerDependencies ?? {})
            .filter(([peer]) => peer.startsWith(SCOPE))
            .map(([peer, spec]) => [peer, spec.replace(/^workspace:/, '')]),
        ),
      },
    ]),
  );
}

describe('a dry run of set-version and the publish planning on a copy of the manifests', () => {
  it('passes over a folder of published packages that has no package.json, as a removed package leaves its ignored build output', () => {
    const dir = scratchWorkspace();
    try {
      mkdirSync(join(dir, PUBLISHED_DIR, 'orm-removed-package', 'node_modules'), {
        recursive: true,
      });
      assert.deepEqual(
        [...readPublishedManifests(dir).keys()],
        [...readPublishedManifests(rootDir).keys()],
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('leaves every manifest byte for byte as it is for the root version', () => {
    const dir = scratchWorkspace();
    try {
      const before = [...readPublishedManifests(dir).keys()].map((rel) =>
        readFileSync(join(dir, rel, 'package.json'), 'utf-8'),
      );
      setVersion(dir, rootVersion);
      const after = [...readPublishedManifests(dir).keys()].map((rel) =>
        readFileSync(join(dir, rel, 'package.json'), 'utf-8'),
      );
      assert.deepEqual(after, before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  for (const [releases, devVersion] of [
    [[], '8.0.1-dev.3'],
    [['8.0.1'], '8.1.0-dev.3'],
    [['8.0.1', '8.1.0'], '8.2.0-dev.3'],
  ] as const) {
    it(`writes every package at ${devVersion}, naming each other at it, and tags it dev${releases.length === 0 ? '' : `, after ${releases.join(' and ')}`}`, () => {
      const dir = scratchWorkspace();
      try {
        for (const release of releases) setVersion(dir, release);
        setVersion(dir, devVersion);
        const written = packed(dir);
        for (const [name, { version, ranges }] of Object.entries(written)) {
          assert.equal(version, devVersion, name);
          for (const [named, range] of Object.entries(ranges)) {
            assert.equal(range, devVersion, `${name} names ${named}`);
          }
        }
        const tags = releaseTagsFor({
          rootDir: dir,
          rootVersion: devVersion,
          names: Object.keys(written),
          publishedVersions: () => [],
        });
        assert.deepEqual(new Set(tags.values()), new Set(['dev']));
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }

  it('plans 8.0.1 and 8.1.0 from trees stamped at 8.0.1 and 8.1.0 as it does from the release candidates', () => {
    const dir = scratchWorkspace();
    try {
      setVersion(dir, '8.0.1');
      assert.deepEqual(planWorkspaceThrough(dir, '8.1.0'), planWorkspaceThrough(rootDir, '8.1.0'));
      assert.deepEqual(planWorkspaceThrough(dir, '8.0.1'), planWorkspaceThrough(rootDir, '8.0.1'));
      setVersion(dir, '8.1.0');
      assert.deepEqual(planWorkspaceThrough(dir, '8.1.0'), planWorkspaceThrough(rootDir, '8.1.0'));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reads the release line from the root version, not from the first published package, which may be below GA', () => {
    const { release } = releaseOfRootVersion(rootVersion);
    const later = rootVersionOfRelease({ major: release.major, minor: release.minor + 1 });
    const target = rootVersionOfRelease({ major: release.major, minor: release.minor + 2 });
    const plan = planWorkspaceThrough(rootDir, later);
    const dir = scratchWorkspace();
    try {
      writeVersions(dir, later, plan);
      const belowGa = [...readPublishedManifests(dir)].find(
        ([, manifest]) => parseVersion(manifest.version).level !== undefined,
      );
      assert.ok(
        belowGa,
        `no package is below GA at ${later}, so no published package can sort first with a version that is not a root version. That case can no longer happen, so delete this test`,
      );
      renameSync(join(dir, belowGa[0]), join(dir, PUBLISHED_DIR, 'aaa-below-ga'));
      assert.deepEqual(planWorkspaceThrough(dir, target), planWorkspaceThrough(rootDir, target));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('writes and tags what the printed plans for 8.0.1 and then 8.1.0 say', () => {
    const dir = scratchWorkspace();
    try {
      for (const version of ['8.0.1', '8.1.0']) {
        setVersion(dir, version);
        const plan = planWorkspaceThrough(rootDir, version);
        const written = packed(dir);
        assert.deepEqual(
          written,
          Object.fromEntries(
            Object.entries(plan).map(([name, planned]) => [
              name,
              { version: planned.version, ranges: planned.ranges },
            ]),
          ),
          version,
        );
        const tags = releaseTagsFor({
          rootDir: dir,
          rootVersion: version,
          names: Object.keys(plan),
          publishedVersions: () => [],
        });
        assert.deepEqual(
          Object.fromEntries(tags),
          Object.fromEntries(Object.entries(plan).map(([name, planned]) => [name, planned.tag])),
          version,
        );
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
