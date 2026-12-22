/**
 * What each published package is released as, for one release: its version, its dist-tag, and the
 * range it writes on each package of ours it names. Scripts load this file from source, before the
 * workspace is built, so it may import only types; it imports nothing.
 */

/** Input a release cannot be planned from; the message names the package and the value. */
export class ReleasePlanError extends Error {}

/** A maturity level below or at general availability. */
export type Level = 'ga' | 'rc' | 'preview' | 'ea';

export type PackageKind = 'facade' | 'platform' | 'extension' | 'library-integration';

export interface ParsedVersion {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  /** The pre-release level and its counter, as in `-preview.3`; `undefined` for a GA version. */
  readonly level: { readonly name: Exclude<Level, 'ga'>; readonly counter: number } | undefined;
  /** The development build counter, as in `-dev.4`. */
  readonly dev: number | undefined;
}

/**
 * The line a release is on: `release-candidates` while every package is published as
 * `X.Y.0-rc.N`, with `N` as its counter; `levels` after, where only a development build has a
 * counter. A development build is always on the levels line: one made while the root is a release
 * candidate is numbered as release 8.0.
 */
export type ReleaseLine =
  | { readonly line: 'release-candidates'; readonly rcCounter: number }
  | {
      readonly line: 'levels';
      /** The development build counter, for a `-dev.N` build. */
      readonly dev: number | undefined;
    };

/** The release a root version stands for. */
export type RootRelease = ReleaseLine & {
  /** The release's major and minor version. */
  readonly release: { readonly major: number; readonly minor: number };
};

export type ReleasePlanInput = RootRelease & {
  /** Each published package's current version. */
  readonly current: Readonly<Record<string, string>>;
  readonly levels: ReadonlyMap<string, Level>;
  readonly kinds: Readonly<Record<string, PackageKind>>;
  /** The packages of ours each package names as a peer dependency. */
  readonly uses: Readonly<Record<string, readonly string[]>>;
  /** The packages that have had a GA release. */
  readonly everGa: ReadonlySet<string>;
  /** The packages that get a fix within the current minor. */
  readonly bump: readonly string[];
};

export interface PlannedPackage {
  readonly version: string;
  readonly tag: string;
  /** The range written on each package of ours this package names. */
  readonly ranges: Readonly<Record<string, string>>;
}

export type ReleasePlan = Readonly<Record<string, PlannedPackage>>;

const LEVEL_ORDER: Readonly<Record<Level, number>> = { ea: 0, preview: 1, rc: 2, ga: 3 };

const NUMBER = '(0|[1-9]\\d*)';
const VERSION = new RegExp(
  `^${NUMBER}\\.${NUMBER}\\.${NUMBER}(?:-(rc|preview|ea)\\.${NUMBER})?(?:-dev\\.${NUMBER})?$`,
);

export function parseVersion(text: string): ParsedVersion {
  const match = VERSION.exec(text);
  if (match === null) {
    throw new ReleasePlanError(
      `"${text}" is not a version this repository publishes: X.Y.Z, optionally followed by -rc.N, -preview.N or -ea.N, and by -dev.N`,
    );
  }
  const [, major, minor, patch, levelName, counter, dev] = match;
  return {
    major: Number(major),
    minor: Number(minor),
    patch: Number(patch),
    level:
      levelName === 'rc' || levelName === 'preview' || levelName === 'ea'
        ? { name: levelName, counter: Number(counter) }
        : undefined,
    dev: dev === undefined ? undefined : Number(dev),
  };
}

export function formatVersion(version: ParsedVersion): string {
  const level =
    version.level === undefined ? '' : `-${version.level.name}.${version.level.counter}`;
  const dev = version.dev === undefined ? '' : `-dev.${version.dev}`;
  return `${version.major}.${version.minor}.${version.patch}${level}${dev}`;
}

export interface LevelViolation {
  readonly user: string;
  readonly userLevel: Level;
  readonly named: string;
  readonly namedLevel: Level;
}

/** Every pair where a package names one of ours at a lower level than its own. */
export function levelViolations(
  levels: ReadonlyMap<string, Level>,
  uses: Readonly<Record<string, readonly string[]>>,
): LevelViolation[] {
  const violations: LevelViolation[] = [];
  for (const [user, named] of Object.entries(uses)) {
    const userLevel = levels.get(user);
    for (const name of named) {
      const namedLevel = levels.get(name);
      if (userLevel === undefined || namedLevel === undefined) continue;
      if (LEVEL_ORDER[namedLevel] < LEVEL_ORDER[userLevel]) {
        violations.push({ user, userLevel, named: name, namedLevel });
      }
    }
  }
  return violations;
}

/**
 * Every package's version, tag and ranges for one release. On the release candidates and in a
 * development build, every package is at the root version and names the others at exactly it,
 * whatever their levels.
 */
export function planRelease(input: ReleasePlanInput): ReleasePlan {
  const names = Object.keys(input.current);
  checkInput(input, names);
  if (ignoresLevels(input)) return rootVersionPlan(input, names);
  const versions = levelVersions(input, names);
  const plan: Record<string, PlannedPackage> = {};
  for (const name of names) {
    const ranges: Record<string, string> = {};
    for (const named of input.uses[name] ?? []) {
      ranges[named] = levelRange(input, name, named);
    }
    plan[name] = { version: versions[name] ?? '', tag: tagOf(input, name), ranges };
  }
  return plan;
}

/** Whether the release gives every package the root version and exact ranges, whatever its level: on the release candidates and in a development build. */
export function ignoresLevels(root: ReleaseLine): boolean {
  return root.line === 'release-candidates' || root.dev !== undefined;
}

function rootVersionPlan(input: ReleasePlanInput, names: readonly string[]): ReleasePlan {
  const version = formatRootVersion(input);
  const tag = input.line === 'release-candidates' ? 'latest' : 'dev';
  return Object.fromEntries(
    names.map((name) => [
      name,
      {
        version,
        tag,
        ranges: Object.fromEntries((input.uses[name] ?? []).map((named) => [named, version])),
      },
    ]),
  );
}

function formatRootVersion(root: RootRelease): string {
  if (root.line === 'release-candidates') {
    return `${root.release.major}.${root.release.minor}.0-rc.${root.rcCounter}`;
  }
  const version = rootVersionOfRelease(root.release);
  return root.dev === undefined ? version : `${version}-dev.${root.dev}`;
}

function checkInput(input: ReleasePlanInput, names: readonly string[]): void {
  const { release } = input;
  if (!isCount(release.major) || !isCount(release.minor)) {
    throw new ReleasePlanError(
      `release ${release.major}.${release.minor} is not a major and minor version`,
    );
  }
  if (input.line === 'levels' && input.dev !== undefined && !isCount(input.dev)) {
    throw new ReleasePlanError(`dev ${input.dev} is not a development build counter`);
  }
  for (const name of names) {
    if (!input.levels.has(name)) throw new ReleasePlanError(`${name} has no declared level`);
    if (input.kinds[name] === undefined) throw new ReleasePlanError(`${name} has no declared kind`);
    parseCurrent(input, name);
  }
  for (const name of input.levels.keys()) {
    if (!names.includes(name))
      throw new ReleasePlanError(`${name} has a declared level but no current version`);
  }
  for (const [user, named] of Object.entries(input.uses)) {
    for (const name of [user, ...named]) {
      if (!names.includes(name))
        throw new ReleasePlanError(`uses names ${name}, which is not one of ours`);
    }
  }
  for (const name of input.bump) {
    if (!names.includes(name))
      throw new ReleasePlanError(`bump names ${name}, which is not one of ours`);
  }
  const violations = levelViolations(input.levels, input.uses);
  if (violations.length > 0) {
    throw new ReleasePlanError(
      violations
        .map(
          (v) =>
            `${v.user} (${v.userLevel}) names ${v.named} (${v.namedLevel}): a package may name only packages at its own level or a higher one`,
        )
        .join('\n'),
    );
  }
  if (input.line === 'release-candidates') {
    if (!Number.isInteger(input.rcCounter)) {
      throw new ReleasePlanError(`rcCounter ${input.rcCounter} is not a release-candidate counter`);
    }
    checkReleaseCandidate(
      `release ${release.major}.${release.minor} at rcCounter ${input.rcCounter}`,
      release,
      input.rcCounter,
    );
    if (input.bump.length > 0) {
      throw new ReleasePlanError(
        'bump applies on the levels line only; the release candidates move together',
      );
    }
  }
}

function parseCurrent(input: ReleasePlanInput, name: string): ParsedVersion {
  const text = input.current[name] ?? '';
  let parsed: ParsedVersion;
  try {
    parsed = parseVersion(text);
  } catch {
    throw new ReleasePlanError(`${name}: "${text}" is not a version this repository publishes`);
  }
  if (parsed.dev !== undefined) {
    throw new ReleasePlanError(`${name}: "${text}" is a development build, not a released version`);
  }
  if (
    parsed.level !== undefined &&
    !isPublishedReleaseCandidate(parsed) &&
    formatVersion({ ...parsed, level: undefined }) !== rootVersionOfRelease(parsed)
  ) {
    throw new ReleasePlanError(
      `${name}: "${text}" is below GA at another patch than ${rootVersionOfRelease(parsed)}, its minor's first; a version below GA keeps its minor's first patch, so that a range on that minor's first version admits it`,
    );
  }
  return parsed;
}

/** One of the `8.0.0-rc.N` versions every package was published as before the levels. */
export function isPublishedReleaseCandidate(version: ParsedVersion): boolean {
  return (
    version.level?.name === 'rc' &&
    version.major === 8 &&
    version.minor === 0 &&
    version.patch === 0
  );
}

/** Refuses a release-candidate line other than the `8.0.0` release candidates, which count from 1. */
function checkReleaseCandidate(
  subject: string,
  release: { readonly major: number; readonly minor: number },
  counter: number,
): void {
  if (release.major !== 8 || release.minor !== 0) {
    throw new ReleasePlanError(
      `${subject} is a release candidate of ${release.major}.${release.minor}; only the 8.0.0 release candidates are planned, and a release-candidate line for another release is not built`,
    );
  }
  if (counter < 1) {
    throw new ReleasePlanError(
      `${subject} is not a release candidate: the release-candidate counter starts at 1`,
    );
  }
}

/**
 * The first release with levels is release `8.0` planned from the release candidates, when every
 * package still holds one `8.0.0-rc.N`.
 */
function isFirstReleaseWithLevels(input: ReleasePlanInput, names: readonly string[]): boolean {
  if (input.release.major !== 8 || input.release.minor !== 0) return false;
  const versions = new Set(names.map((name) => input.current[name]));
  if (versions.size !== 1) return false;
  const [only] = [...versions];
  return only !== undefined && isPublishedReleaseCandidate(parseVersion(only));
}

function levelVersions(input: ReleasePlanInput, names: readonly string[]): Record<string, string> {
  const { major, minor } = input.release;
  const first = isFirstReleaseWithLevels(input, names);
  const versions: Record<string, string> = {};
  for (const name of names) {
    const level = input.levels.get(name);
    const text = input.current[name] ?? '';
    const current = parseCurrent(input, name);
    if (level === undefined) throw new ReleasePlanError(`${name} has no declared level`);
    if (!first && isPublishedReleaseCandidate(current)) {
      throw new ReleasePlanError(
        `${name}: "${text}" is a release candidate; packages leave the release candidates only at release 8.0, all together, so release ${major}.${minor} cannot be planned from it`,
      );
    }
    versions[name] = first
      ? firstVersionOfMinor({ major, minor }, level)
      : nextVersion(name, text, current, level, input);
  }
  return versions;
}

function nextVersion(
  name: string,
  text: string,
  current: ParsedVersion,
  level: Level,
  input: ReleasePlanInput,
): string {
  const { major, minor } = input.release;
  const order = major - current.major || minor - current.minor;
  if (order < 0) {
    throw new ReleasePlanError(
      `${name}: release ${major}.${minor} is older than its current version "${text}"`,
    );
  }
  const first = (): string => firstVersionOfMinor({ major, minor }, level);
  if (major > current.major) return first();
  const currentLevel = current.level?.name ?? 'ga';
  if (currentLevel === 'ga' && level !== 'ga') {
    throw new ReleasePlanError(
      `${name}: its level is ${level} but it is GA at "${text}"; a GA package stays GA until the next major version`,
    );
  }
  if (order > 0) return first();
  if (LEVEL_ORDER[level] < LEVEL_ORDER[currentLevel]) {
    throw new ReleasePlanError(
      `${name}: its level is ${level} but its current version "${text}" is ${currentLevel}; within a minor a level may go up, not down, because a version can only move forward`,
    );
  }
  if (level !== currentLevel) return first();
  if (!input.bump.includes(name)) return text;
  return formatVersion(
    current.level === undefined
      ? { ...current, patch: current.patch + 1 }
      : { ...current, level: { ...current.level, counter: current.level.counter + 1 } },
  );
}

/**
 * The first version of a minor for a package at `level`: `X.Y.0` for GA and `X.Y.0-<level>.0` below
 * it, except at release `8.0`, where every package starts at patch 1, `8.0.1` or
 * `8.0.1-<level>.0`, so that none sorts below the release candidates `8.0.0-rc.N` published before
 * it. Every version a minor starts at and every range on one comes from here.
 */
export function firstVersionOfMinor(
  release: { readonly major: number; readonly minor: number },
  level: Level,
): string {
  const root = rootVersionOfRelease(release);
  return level === 'ga' ? root : `${root}-${level}.0`;
}

/** The root version of a release on the levels line: `8.0.1` for release `8.0`, `X.Y.0` for any other. */
export function rootVersionOfRelease(release: {
  readonly major: number;
  readonly minor: number;
}): string {
  const patch = release.major === 8 && release.minor === 0 ? 1 : 0;
  return `${release.major}.${release.minor}.${patch}`;
}

function levelRange(input: ReleasePlanInput, user: string, named: string): string {
  const level = input.levels.get(named);
  if (level === undefined) throw new ReleasePlanError(`${user} names ${named}, which has no level`);
  const kind = input.kinds[user];
  const widens = kind === 'extension' || kind === 'library-integration';
  const operator = widens && level === 'ga' ? '^' : '~';
  return `${operator}${firstVersionOfMinor(input.release, level)}`;
}

function tagOf(input: ReleasePlanInput, name: string): string {
  return tagOfLevel(input.levels.get(name), input.everGa.has(name));
}

/**
 * The tag a release on the levels line gives a package at `level`: `latest` for a GA package and
 * for one below GA that has never been GA, otherwise its level's name.
 */
export function tagOfLevel(level: Level | undefined, everGa: boolean): string {
  if (level === 'ga') return 'latest';
  return everGa && level !== undefined ? level : 'latest';
}

function isCount(value: number): boolean {
  return Number.isInteger(value) && value >= 0;
}

/**
 * The release a root version stands for. The root version is `8.0.0-rc.N` on the release-candidate
 * line and `rootVersionOfRelease` on the levels line, where it may be followed by `-dev.N` for a
 * development build; a development build of a release candidate is refused, because it is numbered
 * as release 8.0. Packages may carry other levels and patches; the root never does.
 */
export function releaseOfRootVersion(version: string): RootRelease {
  const parsed = parseVersion(version);
  const release = { major: parsed.major, minor: parsed.minor };
  if (parsed.patch === 0 && parsed.level?.name === 'rc') {
    checkReleaseCandidate(`root version "${version}"`, release, parsed.level.counter);
    if (parsed.dev !== undefined) {
      throw new ReleasePlanError(
        `root version "${version}" is a development build of a release candidate; a development build on the release candidates is numbered as release 8.0, ${rootVersionOfRelease({ major: 8, minor: 0 })}-dev.${parsed.dev}`,
      );
    }
    return { release, line: 'release-candidates', rcCounter: parsed.level.counter };
  }
  if (parsed.level === undefined) {
    const root = rootVersionOfRelease(release);
    if (formatVersion({ ...parsed, dev: undefined }) === root) {
      return { release, line: 'levels', dev: parsed.dev };
    }
    if (parsed.major === 8 && parsed.minor === 0 && parsed.patch === 0) {
      throw new ReleasePlanError(
        `root version "${version}" is not a release: release 8.0 is cut as 8.0.1, because every package was published as 8.0.0-rc.N before it and no version of release 8.0 may sort below those`,
      );
    }
    throw new ReleasePlanError(
      `root version "${version}" is not the root version of release ${release.major}.${release.minor}, which is ${root}`,
    );
  }
  throw new ReleasePlanError(
    `root version "${version}" is neither a release candidate 8.0.0-rc.N nor the root version of a release, such as 8.1.0`,
  );
}

export interface PublishedManifest {
  readonly name: string;
  readonly version: string;
  readonly peerDependencies?: Readonly<Record<string, string>>;
}

const OUR_SCOPE = '@prisma/orm-';

/**
 * The plan input for a root version, read from the published packages' manifests: each package's
 * current version, and the packages of ours it names as peers. A tree stamped for a development
 * build has every package at the same `X.Y.Z-dev.N`; its `-dev.N` is dropped only so that the
 * input parses, and the result is not the version any package was stamped from. That is safe for
 * planning a development build, which does not read the current versions, and for no other plan.
 */
export function planInputFor(options: {
  readonly rootVersion: string;
  readonly manifests: readonly PublishedManifest[];
  readonly levels: ReadonlyMap<string, Level>;
  readonly kinds: Readonly<Record<string, PackageKind>>;
  readonly everGa: ReadonlySet<string>;
}): ReleasePlanInput {
  return {
    ...releaseOfRootVersion(options.rootVersion),
    current: Object.fromEntries(
      options.manifests.map((m) => [m.name, m.version.replace(/-dev\.\d+$/, '')]),
    ),
    uses: Object.fromEntries(
      options.manifests.map((m) => [
        m.name,
        Object.keys(m.peerDependencies ?? {}).filter((peer) => peer.startsWith(OUR_SCOPE)),
      ]),
    ),
    levels: options.levels,
    kinds: options.kinds,
    everGa: options.everGa,
    bump: [],
  };
}
