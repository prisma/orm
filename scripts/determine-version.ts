#!/usr/bin/env node

/**
 * Composes the version + dist-tag the publish workflow will use.
 *
 * The base version comes from the root `package.json` (the
 * source-of-truth introduced by the package.json-versioning refactor).
 * This script is responsible only for the suffix and dist-tag
 * appropriate to the GitHub event:
 *
 * - `push`              → if the root `version` changed in this push, a
 *                          release: `<base>` (no suffix) under `RELEASE_TAG`.
 *                          This is how a merged `chore(release): ...` PR
 *                          ships a release automatically. A release never
 *                          moves `latest`; the promotion workflow does
 *                          (docs/oss/releasing.md). The plan also carries
 *                          `devVersion` so the workflow publishes a dev
 *                          build of the same commit.
 *                         Otherwise, a development build, dist-tag `dev`:
 *                          the upcoming release's root version and
 *                          `-dev.N` (`8.0.1-dev.N` on the release
 *                          candidates, `8.1.0-dev.N` after release 8.0);
 *                          see `composeDevVersion`.
 * - `workflow_dispatch` → `<base>` (no suffix), dist-tag from
 *                          `INPUT_DIST_TAG` (defaults to `RELEASE_TAG`).
 *                          A `RELEASE_TAG` dispatch is a release run: the
 *                          recovery path for a failed release publish, and
 *                          a real one carries `devVersion` too. `latest` is
 *                          refused.
 *
 * Outputs `version`, `tag`, `release` (`true` for a release run) and
 * `devVersion` (empty unless a real release run) to `$GITHUB_OUTPUT` for
 * downstream workflow steps.
 */

import { execFileSync, execSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'pathe';
import type { PreviousVersionLookup, VersionResult } from './determine-version-utils.ts';
import {
  assertCanonicalBase,
  latestDevVersionOf,
  planDispatchPublish,
  planPushPublish,
  RELEASE_TAG,
} from './determine-version-utils.ts';

// Beside the git tags, the counter reads one package's `dev` dist-tag, and
// that package must be one this repo still publishes on every dev build.
// The standalone bin used to be it, but #30005 retired it and stopped
// publishing it — leaving its `dev` tag frozen one build behind the packages
// that do ship. A frozen anchor can re-issue a development version npm already
// holds and fail the publish, so anchor on the toolchain shell instead.
const PACKAGE_NAME = process.argv[2] ?? '@prisma/orm-toolchain';

const rootDir = dirname(dirname(fileURLToPath(import.meta.url)));

function readRootVersion(): string {
  const pkgPath = join(rootDir, 'package.json');
  const parsed = JSON.parse(readFileSync(pkgPath, 'utf-8')) as { version?: unknown };
  if (typeof parsed.version !== 'string' || parsed.version.length === 0) {
    throw new Error(
      `Root package.json (${pkgPath}) is missing a \`version\` field. ` +
        'The publish pipeline now reads the version directly from the workspace root; ' +
        'set it (e.g. `pnpm bump-version`) before publishing.',
    );
  }
  return parsed.version;
}

function run(command: string): string | undefined {
  try {
    return execSync(command, { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
  } catch {
    return undefined;
  }
}

function getLatestDevVersion(): string | undefined {
  const distTag = run(`npm view "${PACKAGE_NAME}" dist-tags.dev`);
  const gitTags = execFileSync('git', ['tag', '--list', 'v*-dev.*'], {
    cwd: rootDir,
    encoding: 'utf-8',
  });
  return latestDevVersionOf(baseVersion, [
    ...(distTag === undefined ? [] : [distTag]),
    ...gitTags.split('\n').map((tag) => tag.replace(/^v/, '')),
  ]);
}

/**
 * Reads the root `package.json` `version` at `PUSH_BEFORE_SHA` (the ref
 * that `main` pointed at *before* the push). Distinguishes "we
 * successfully read the previous file" (so the comparison is meaningful)
 * from "we couldn't" (shallow clone, missing SHA, etc.) so the caller
 * can fall back to the safe `dev` path on any I/O hiccup.
 */
function readPreviousRootVersion(): PreviousVersionLookup {
  const beforeSha = process.env.PUSH_BEFORE_SHA;
  if (!beforeSha || /^0+$/.test(beforeSha)) {
    return { available: false };
  }
  try {
    const json = execFileSync('git', ['show', `${beforeSha}:package.json`], {
      cwd: rootDir,
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const parsed = JSON.parse(json) as { version?: unknown };
    return {
      available: true,
      version: typeof parsed.version === 'string' ? parsed.version : undefined,
    };
  } catch {
    return { available: false };
  }
}

function writeGitHubOutput(result: VersionResult): void {
  const outputFile = process.env.GITHUB_OUTPUT;
  if (outputFile) {
    appendFileSync(outputFile, `version<<EOF\n${result.version}\nEOF\n`);
    appendFileSync(outputFile, `tag<<EOF\n${result.tag}\nEOF\n`);
    appendFileSync(outputFile, `release<<EOF\n${result.release}\nEOF\n`);
    appendFileSync(outputFile, `devVersion<<EOF\n${result.devVersion ?? ''}\nEOF\n`);
  }
}

const eventName = process.env.GITHUB_EVENT_NAME;
const inputDistTag = process.env.INPUT_DIST_TAG;

const baseVersion = readRootVersion();
assertCanonicalBase(baseVersion);

console.log(`Event:                 ${eventName}`);
console.log(`Base version (root):   ${baseVersion}`);
console.log(`Dev counter anchor:    ${PACKAGE_NAME}`);

let result: VersionResult;

switch (eventName) {
  case 'workflow_dispatch':
    // `??` is wrong here: an empty INPUT_DIST_TAG would slip through as
    // the dist-tag and cause `pnpm publish --tag ""` to fail downstream.
    result = planDispatchPublish(
      baseVersion,
      inputDistTag || RELEASE_TAG,
      process.env.INPUT_DRY_RUN === 'true',
      getLatestDevVersion(),
    );
    break;

  case 'push': {
    const previous = readPreviousRootVersion();
    result = planPushPublish(baseVersion, previous, getLatestDevVersion());
    if (result.release) {
      console.log(
        `Previous root version: ${previous.available ? (previous.version ?? '(unset)') : '(unreadable)'} → release bump detected.`,
      );
    }
    break;
  }

  default:
    throw new Error(`don't know how to handle event ${eventName}`);
}

console.log(`Resolved version:      ${result.version}`);
console.log(`Resolved dist-tag:     ${result.tag}`);
console.log(`Release:               ${result.release}`);
if (result.devVersion) {
  console.log(`Dev follow-up version: ${result.devVersion}`);
}
writeGitHubOutput(result);
