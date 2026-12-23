#!/usr/bin/env node

// Checks a published release before the promotion workflow moves `latest` to it, and writes what
// to move (docs/oss/releasing.md). It moves no tag and needs no token. Usage:
//   node scripts/promote-release.ts <root version> [--release-root <dir>] [--allow-downgrade]
//                                   [--plan-out <file>]
// `--release-root` is a checkout of the release's tag, `v<version>`, read as data only: its root
// `package.json` and the manifests of its published packages. It defaults to this repository.
// Stops when any package is not on the registry at its version, and when a move would take
// `latest` back to an older version unless `--allow-downgrade` is given.

import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  formatPromotion,
  type Promotion,
  PromotionError,
  planPromotion,
  promotionPlan,
  type RegistryState,
  registryStateFrom,
  releaseRootMismatch,
} from './promote-release-utils.ts';
import { readPublishedManifests } from './release-plan-workspace.ts';

const USAGE =
  'Usage: node scripts/promote-release.ts <root version> [--release-root <dir>] [--allow-downgrade] [--plan-out <file>]';

function readRegistry(name: string): RegistryState {
  const state = registryStateFrom(
    name,
    spawnSync('npm', ['view', name, 'versions', 'dist-tags', 'time', '--json'], {
      encoding: 'utf-8',
    }),
  );
  return state.versions.length === 0 ? state : { ...state, latest: latestOf(name) };
}

/** The current `latest`, read from an address the registry does not cache, unlike `npm view`'s. */
function latestOf(name: string): string | undefined {
  const { status, stdout, stderr } = spawnSync(
    'curl',
    [
      '-fsS',
      '--max-time',
      '30',
      '--retry',
      '3',
      `https://registry.npmjs.org/-/package/${name.replace('/', '%2f')}/dist-tags`,
    ],
    { encoding: 'utf-8' },
  );
  if (status !== 0) {
    throw new PromotionError(`Reading the current latest of ${name} failed: ${stderr}`);
  }
  try {
    return JSON.parse(stdout).latest;
  } catch {
    throw new PromotionError(
      `Reading the current latest of ${name} failed: the registry's answer is not JSON:\n${stdout}`,
    );
  }
}

interface Options {
  readonly version: string;
  readonly releaseRoot: string;
  readonly allowDowngrade: boolean;
  readonly planOut: string | undefined;
}

function parseArgs(args: readonly string[]): Options | undefined {
  let version: string | undefined;
  let releaseRoot = dirname(dirname(fileURLToPath(import.meta.url)));
  let allowDowngrade = false;
  let planOut: string | undefined;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? '';
    const value = args[index + 1];
    if (arg === '--allow-downgrade') {
      allowDowngrade = true;
    } else if (arg === '--release-root' && value !== undefined) {
      releaseRoot = resolve(value);
      index++;
    } else if (arg === '--plan-out' && value !== undefined) {
      planOut = resolve(value);
      index++;
    } else if (!arg.startsWith('--') && version === undefined) {
      version = arg;
    } else {
      return undefined;
    }
  }
  return version === undefined ? undefined : { version, releaseRoot, allowDowngrade, planOut };
}

function main(args: readonly string[]): number {
  const options = parseArgs(args);
  if (options === undefined) {
    console.error(USAGE);
    return 2;
  }
  const rootVersion: string = JSON.parse(
    readFileSync(join(options.releaseRoot, 'package.json'), 'utf-8'),
  ).version;
  const mismatch = releaseRootMismatch(rootVersion, options.version);
  if (mismatch !== undefined) {
    console.error(mismatch);
    return 1;
  }

  const packages = [...readPublishedManifests(options.releaseRoot).values()].map(
    ({ name, version }) => ({ name, version }),
  );
  let promotion: Promotion;
  try {
    const registry = new Map(packages.map(({ name }) => [name, readRegistry(name)]));
    promotion = planPromotion({
      rootVersion,
      packages,
      registry,
      allowDowngrade: options.allowDowngrade,
    });
  } catch (error) {
    if (!(error instanceof PromotionError)) throw error;
    console.error(error.message);
    return 1;
  }
  console.log(`Promoting release ${options.version} to latest:`);
  console.log(formatPromotion(promotion));
  if (options.planOut !== undefined) {
    writeFileSync(
      options.planOut,
      `${JSON.stringify(promotionPlan(options.version, promotion))}\n`,
    );
  }
  return 0;
}

process.exitCode = main(process.argv.slice(2));
