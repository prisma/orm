// The release plan for this workspace: the plan from
// `packages/0-shared/publish-surface/src/release-plan.ts`, fed with the published packages'
// manifests, their declared levels, and kinds. The scripts load the publish-surface sources directly,
// because they run before the workspace is built.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { packageKinds, packageLevels } from '../packages/0-shared/publish-surface/src/levels.ts';
import {
  type Level,
  type PublishedManifest,
  planInputFor,
  planRelease,
  type ReleasePlan,
  releaseOfRootVersion,
  rootVersionOfRelease,
} from '../packages/0-shared/publish-surface/src/release-plan.ts';
import { publicShells } from '../packages/0-shared/publish-surface/src/shells.ts';

export const PUBLISHED_DIR = join('packages', '9-public', '@prisma');

/** Where `set-version` records each published package's version for `prisma orm init`. */
export const RELEASE_VERSIONS_PATH = join(
  'packages',
  '1-framework',
  '3-tooling',
  'cli',
  'src',
  'orm',
  'release-versions.json',
);

export interface WorkspaceManifest extends PublishedManifest {
  readonly private?: boolean;
}

/** The manifest of every package under `packages/9-public/@prisma`, by its folder; a folder with no `package.json`, which a removed package's ignored build output leaves, is passed over. */
export function readPublishedManifests(rootDir: string): Map<string, WorkspaceManifest> {
  const manifests = new Map<string, WorkspaceManifest>();
  for (const dir of readdirSync(join(rootDir, PUBLISHED_DIR)).sort()) {
    const manifestPath = join(rootDir, PUBLISHED_DIR, dir, 'package.json');
    if (!existsSync(manifestPath)) continue;
    const manifest: WorkspaceManifest = JSON.parse(readFileSync(manifestPath, 'utf-8'));
    if (manifest.private !== true) manifests.set(join(PUBLISHED_DIR, dir), manifest);
  }
  return manifests;
}

/** The plan for `rootVersion`, from the published manifests as they are on disk. */
export function planWorkspace(
  rootDir: string,
  rootVersion: string,
  everGa: ReadonlySet<string> = new Set(),
): ReleasePlan {
  return planFrom([...readPublishedManifests(rootDir).values()], rootVersion, everGa);
}

/**
 * The plan for a later release, reached from the workspace's manifests one release at a time: from
 * the `8.0.0` release candidates through `8.0.1` and each minor after it, so a package's version at
 * the asked release follows from the one it had at the release before, as it will when the releases
 * are cut. For printing what a release will hold; `planWorkspace` plans the root version itself.
 */
export function planWorkspaceThrough(
  rootDir: string,
  rootVersion: string,
  everGa: ReadonlySet<string> = new Set(),
): ReleasePlan {
  const target = releaseOfRootVersion(rootVersion);
  let manifests: PublishedManifest[] = [...readPublishedManifests(rootDir).values()];
  const current = releaseOfRootVersion(readRootVersion(rootDir));
  if (current.line === 'release-candidates' && target.line === 'levels') {
    for (let minor = 0; minor < target.release.minor; minor++) {
      const plan = planFrom(
        manifests,
        rootVersionOfRelease({ major: target.release.major, minor }),
        everGa,
      );
      manifests = manifests.map((manifest) => ({
        ...manifest,
        version: plan[manifest.name]?.version ?? manifest.version,
      }));
    }
  }
  return planFrom(manifests, rootVersion, everGa);
}

function readRootVersion(rootDir: string): string {
  const manifest: { readonly version: string } = JSON.parse(
    readFileSync(join(rootDir, 'package.json'), 'utf-8'),
  );
  return manifest.version;
}

function planFrom(
  manifests: readonly PublishedManifest[],
  rootVersion: string,
  everGa: ReadonlySet<string>,
): ReleasePlan {
  return planRelease(
    planInputFor({
      rootVersion,
      manifests,
      levels: packageLevels,
      kinds: packageKinds(publicShells),
      everGa,
    }),
  );
}

export function levelOf(name: string): Level | undefined {
  return packageLevels.get(name);
}

/** A plan as a table: package, level, version, tag, and the range on each package it names. */
export function formatPlanTable(plan: ReleasePlan): string {
  const rows = Object.entries(plan)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([name, planned]) => {
      const level = packageLevels.get(name);
      const ranges = Object.entries(planned.ranges)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([named, range]) => `${named} ${range}`);
      return [
        name,
        level ?? '?',
        planned.version,
        planned.tag,
        ranges.length === 0 ? '-' : ranges.join(', '),
      ];
    });
  const widths = [0, 1, 2, 3].map((column) =>
    Math.max(...rows.map((row) => (row[column] ?? '').length)),
  );
  return `${rows
    .map((row) =>
      row.map((cell, column) => (column < 4 ? cell.padEnd(widths[column] ?? 0) : cell)).join('  '),
    )
    .join('\n')}\n`;
}

export { releaseOfRootVersion };
