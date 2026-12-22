// This module is intentionally pure. All npm/dist-tag I/O and filesystem
// reads live in the callers (`scripts/determine-version.ts`,
// `scripts/bump-version.ts`); this file is reserved for deterministic
// helpers exercised under `node --test` from `pnpm test:scripts`.

import {
  formatVersion,
  type ParsedVersion,
  parseVersion,
  releaseOfRootVersion,
  rootVersionOfRelease,
} from '../packages/0-shared/publish-surface/src/release-plan.ts';

/**
 * Given the current version, computes the next minor's zero-patch
 * form: `0.7.0` -> `0.8.0`, `1.2.5` -> `1.3.0`. Pure / deterministic.
 * Pre-release suffixes on the input are ignored (`0.7.0-foo` -> `0.8.0`).
 */
export function computeNextMinor(current: string): string {
  const { major, minor } = parseVersion(current);
  return `${major}.${minor + 1}.0`;
}

/**
 * Computes the next release version from the current base
 * (see docs/oss/releasing.md):
 *
 * - `8.0.0-rc.N` -> `8.0.0-rc.N+1` — the RC line advances its counter.
 * - pre-8 stable (`0.17.0`) -> `8.0.0-rc.1` — the one-time transition
 *   onto the v8 RC line; there are no further `0.x` minors.
 * - stable `>= 8` -> next minor: `8.0.1` -> `8.1.0`.
 */
export function computeNextReleaseVersion(current: string): string {
  assertCanonicalBase(current);
  const parsed = parseVersion(current);
  if (parsed.level?.name === 'rc') {
    return `8.0.0-rc.${parsed.level.counter + 1}`;
  }
  if (parsed.major < 8) {
    return '8.0.0-rc.1';
  }
  return computeNextMinor(current);
}

/**
 * The dist-tag a release is published under. A release never moves `latest`: a dispatch of
 * `.github/workflows/publish.yml` with `promote-version` moves it once the products that depend on each
 * other are all released (docs/oss/releasing.md).
 */
export const RELEASE_TAG = 'next';

export interface DevBuild {
  version: string;
  tag: string;
}

export interface VersionResult extends DevBuild {
  /** Whether the run publishes a release: the version check, release notes and GitHub Release apply. */
  release: boolean;
  devVersion?: string;
}

export type PreviousVersionLookup =
  | { available: true; version: string | undefined }
  | { available: false };

/**
 * The publish plan for a push to `main`. A changed root version means
 * the push is a release bump: publish `<base>` under `RELEASE_TAG`, plus a
 * development build follow-up so the `dev` dist-tag is on a build of the
 * release. An unchanged (or unreadable — a transient git error must
 * never silently publish a release) previous version means the usual
 * dev-only publish. Adopted from prisma/composer#241.
 */
export function planPushPublish(
  base: string,
  previous: PreviousVersionLookup,
  latestDevVersion: string | undefined,
): VersionResult {
  const isReleaseBump = previous.available && previous.version !== base;
  if (isReleaseBump) {
    return {
      version: base,
      tag: RELEASE_TAG,
      release: true,
      devVersion: composeDevVersion(base, latestDevVersion).version,
    };
  }
  return { ...composeDevVersion(base, latestDevVersion), release: false };
}

/**
 * The publish plan for a `workflow_dispatch`. A `RELEASE_TAG` dispatch is a
 * release run, the recovery path for a failed release publish, so a real one
 * carries the same development build follow-up as a release push. `latest`
 * is refused: only the promotion workflow moves it. Any other tag publishes
 * only that tag.
 */
export function planDispatchPublish(
  base: string,
  tag: string,
  isDryRun: boolean,
  latestDevVersion: string | undefined,
): VersionResult {
  if (tag === 'latest') {
    throw new Error(
      `A publish never moves the latest dist-tag. To publish release ${base}, dispatch with dist-tag=${RELEASE_TAG}; to move latest to it, dispatch this workflow with promote-version=${base} (docs/oss/releasing.md).`,
    );
  }
  if (tag !== RELEASE_TAG) return { version: base, tag, release: false };
  return {
    version: base,
    tag,
    release: true,
    ...(isDryRun ? {} : { devVersion: composeDevVersion(base, latestDevVersion).version }),
  };
}

/**
 * The version of a development build of `baseVersion`, given the version the anchor package has
 * under the `dev` dist-tag. Every package is published at it. From Prisma 8 it is the upcoming
 * release's root version followed by `-dev.N`, so it sorts below every version of that release and
 * above `baseVersion`: no range a user writes on a release accepts it. The counter goes up by one
 * for each build of one upcoming release and starts again at 1 for the next. A development build
 * with a suffix the repository does not publish stops here, naming it.
 */
export function composeDevVersion(
  baseVersion: string,
  latestDevVersion: string | undefined,
): DevBuild {
  const upcoming = upcomingRootVersion(baseVersion);
  const latest = latestDevVersion === undefined ? undefined : parseVersion(latestDevVersion);
  const buildNumber =
    latest?.dev !== undefined && formatVersion({ ...latest, dev: undefined }) === upcoming
      ? latest.dev + 1
      : 1;
  return { version: `${upcoming}-dev.${buildNumber}`, tag: 'dev' };
}

/**
 * The newest development build towards the release after `baseVersion`. The registry shows a build
 * only minutes after accepting it, so `versions` has to include the git tags as well as the `dev`
 * dist-tag: a number read from the dist-tag alone can already belong to another commit.
 */
export function latestDevVersionOf(
  baseVersion: string,
  versions: readonly string[],
): string | undefined {
  const prefix = `${upcomingRootVersion(baseVersion)}-dev.`;
  const numbers = versions
    .filter((version) => version.startsWith(prefix))
    .map((version) => version.slice(prefix.length))
    .filter((number) => /^\d+$/.test(number))
    .map(Number);
  return numbers.length === 0 ? undefined : `${prefix}${Math.max(...numbers)}`;
}

/**
 * The root version of the release after `baseVersion`: `8.0.1` on the `8.0.0` release candidates,
 * the next minor's after them (`8.0.1` gives `8.1.0`). Before Prisma 8, `baseVersion` itself.
 */
function upcomingRootVersion(baseVersion: string): string {
  if (parseVersion(baseVersion).major < 8) return baseVersion;
  const { line, release } = releaseOfRootVersion(baseVersion);
  return rootVersionOfRelease(
    line === 'release-candidates' ? release : { ...release, minor: release.minor + 1 },
  );
}

/**
 * Asserts that a base version is canonical: a clean pre-8 release
 * (`major.minor.patch`), or a Prisma 8 root version as
 * `releaseOfRootVersion` defines it (`8.0.0-rc.N` with N ≥ 1, `8.0.1`, then
 * `X.Y.0`), with no development suffix. Used to fail-fast in the publish
 * workflow if root `package.json` was edited to something other than a
 * release shape; without this guard, a malformed root would compose
 * nonsense publish versions like `0.7.0-foo-dev.1`.
 */
export function assertCanonicalBase(base: string): void {
  let parsed: ParsedVersion | undefined;
  try {
    parsed = parseVersion(base);
  } catch {
    parsed = undefined;
  }
  if (
    parsed === undefined ||
    parsed.dev !== undefined ||
    (parsed.major < 8 && parsed.level !== undefined)
  ) {
    throw new Error(
      `Base version "${base}" is not canonical. ` +
        'The root package.json `version` must be a clean release shape ("0.7.0") ' +
        'or a Prisma 8 root version ("8.0.0-rc.N" with N >= 1, "8.0.1", then "X.Y.0"); nothing else is permitted on `main`.',
    );
  }
  if (parsed.major < 8) return;
  try {
    releaseOfRootVersion(base);
  } catch (cause) {
    throw new Error(
      `Base version "${base}" is not canonical: ${cause instanceof Error ? cause.message : String(cause)}`,
      { cause },
    );
  }
}
