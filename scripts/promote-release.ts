#!/usr/bin/env node

// Moves the `latest` dist-tag of every published package to the version a release gave it. A
// release is published under `rc`; this is the separate step that makes it what a bare install
// gets (docs/oss/releasing.md). Run it from a checkout of the release's tag, `v<version>`, so the
// release plan is read from the manifests the release committed. Usage:
//   node scripts/promote-release.ts <root version> [--dry-run]
// Before changing anything it checks every package is on the registry at its version, and stops
// if any is not. A package whose `latest` is already there is left alone, so a second run is
// harmless. Moving a tag needs registry write access: `NODE_AUTH_TOKEN` read through an `.npmrc`.

import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { releasePlanFor } from './publish-packages-utils.mjs';
import {
  formatPromotion,
  type Promotion,
  PromotionError,
  planPromotion,
  type RegistryState,
} from './promote-release-utils.ts';
import { readPublishedManifests } from './release-plan-workspace.ts';

const rootDir = dirname(dirname(fileURLToPath(import.meta.url)));

function readRegistry(name: string): RegistryState {
  const result = spawnSync('npm', ['view', name, 'versions', 'dist-tags', '--json'], {
    encoding: 'utf-8',
  });
  if (result.status !== 0) {
    if (/E404|404 Not Found/.test(`${result.stdout}${result.stderr}`)) {
      return { versions: [], latest: undefined };
    }
    throw new Error(`Could not read ${name} from the registry:\n${result.stderr}`);
  }
  const view: { versions?: string | string[]; 'dist-tags'?: Record<string, string> } = JSON.parse(
    result.stdout,
  );
  const versions = view.versions ?? [];
  return {
    versions: Array.isArray(versions) ? versions : [versions],
    latest: view['dist-tags']?.latest,
  };
}

function main(args: readonly string[]): number {
  const dryRun = args.includes('--dry-run');
  const positional = args.filter((arg) => !arg.startsWith('--'));
  const unknown = args.filter((arg) => arg.startsWith('--') && arg !== '--dry-run');
  const version = positional[0];
  if (version === undefined || positional.length > 1 || unknown.length > 0) {
    console.error('Usage: node scripts/promote-release.ts <root version> [--dry-run]');
    return 2;
  }
  const rootVersion: string = JSON.parse(
    readFileSync(join(rootDir, 'package.json'), 'utf-8'),
  ).version;
  if (rootVersion !== version) {
    console.error(
      `This checkout is release ${rootVersion}, not ${version}. Check out the release's tag, v${version}, and run again.`,
    );
    return 1;
  }

  const names = [...readPublishedManifests(rootDir).values()].map(({ name }) => name);
  const registry = new Map(names.map((name) => [name, readRegistry(name)]));
  const plan = releasePlanFor({
    rootDir,
    rootVersion: version,
    names,
    publishedVersions: (name: string) => registry.get(name)?.versions ?? [],
  });

  let promotion: Promotion;
  try {
    promotion = planPromotion(plan, registry);
  } catch (error) {
    if (!(error instanceof PromotionError)) throw error;
    console.error(error.message);
    return 1;
  }
  console.log(
    `Promoting release ${version} to latest${dryRun ? ' (dry run: nothing changes)' : ''}.`,
  );
  console.log(formatPromotion(promotion, dryRun));
  if (dryRun) return 0;

  for (const { name, version: target } of promotion.moves) {
    execFileSync('npm', ['dist-tag', 'add', `${name}@${target}`, 'latest'], { stdio: 'inherit' });
    console.log(`Moved ${name} latest to ${target}.`);
  }
  return 0;
}

process.exitCode = main(process.argv.slice(2));
