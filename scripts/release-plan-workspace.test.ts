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

/** The root version of the release that many minors after the one the root version names. */
function minorsAhead(count: number): string {
  const { release } = releaseOfRootVersion(rootVersion);
  return rootVersionOfRelease({ major: release.major, minor: release.minor + count });
}

describe('print-release-plan', () => {
  it('prints the plan of the root version', () => {
    assert.deepEqual(rows(printed()), rows(formatPlanTable(planWorkspace(rootDir, rootVersion))));
  });

  it('prints the plan of a later release', () => {
    const later = minorsAhead(2);
    assert.deepEqual(
      rows(printed(later)),
      rows(formatPlanTable(planWorkspaceThrough(rootDir, later))),
    );
  });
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

  for (const count of [0, 1, 2]) {
    const releases = Array.from({ length: count }, (_, index) => minorsAhead(index + 1));
    const devVersion = `${minorsAhead(count + 1)}-dev.3`;
    it(`writes every package at the development version, naming each other at it, and tags it dev, ${count} releases after the root version`, () => {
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

  it('plans a later release from a tree stamped at a release before it, or at it, as it does from this one', () => {
    const [next, later] = [minorsAhead(1), minorsAhead(2)];
    const dir = scratchWorkspace();
    try {
      setVersion(dir, next);
      assert.deepEqual(planWorkspaceThrough(dir, next), planWorkspaceThrough(rootDir, next));
      assert.deepEqual(planWorkspaceThrough(dir, later), planWorkspaceThrough(rootDir, later));
      setVersion(dir, later);
      assert.deepEqual(planWorkspaceThrough(dir, later), planWorkspaceThrough(rootDir, later));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reads the release line from the root version, not from the first published package, which may be below GA', () => {
    const later = minorsAhead(1);
    const target = minorsAhead(2);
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

  it('writes and tags what the plans for the next two releases say', () => {
    const dir = scratchWorkspace();
    try {
      for (const version of [minorsAhead(1), minorsAhead(2)]) {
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
