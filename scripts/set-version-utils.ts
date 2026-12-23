// Pure helpers consumed by `set-version.ts`. Kept side-effect-free so
// the unit tests in `set-version-utils.test.ts` can exercise them
// without running the full publish-time version-stamp pipeline.

import {
  ignoresLevels,
  type ReleasePlan,
  releaseOfRootVersion,
} from '../packages/0-shared/publish-surface/src/release-plan.ts';

export interface MutablePackageJson {
  name?: string;
  version?: string;
  private?: boolean;
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  [key: string]: unknown;
}

const DEP_FIELDS = [
  'dependencies',
  'peerDependencies',
  'devDependencies',
  'optionalDependencies',
] as const;

export interface PlanSpecifierRule {
  /** The root version, `-dev.N` included for a development build. */
  readonly rootVersion: string;
  /** The names of the published packages. */
  readonly published: ReadonlySet<string>;
  /**
   * The range the release plan gives this manifest's package on each published package it names;
   * `undefined` for a package that is not published.
   */
  readonly ranges: Readonly<Record<string, string>> | undefined;
}

/**
 * Rewrite every workspace dep spec in `packageJson` from the release plan. Mutates in place.
 *
 * A published package's specifier on a package of ours it names is the plan's range, under
 * `peerDependencies` and `devDependencies` alike: `workspace:8.0.0-rc.26` on the release candidates,
 * `workspace:~8.1.0` or `workspace:~8.1.0-preview.0` on the levels line, and pnpm publishes it as
 * written without the protocol. Any other specifier on a published package is the root version
 * on the release candidates and in a development build, where every published package is at it, as
 * one version for all wrote it; on a release of the levels line it is `workspace:*`, which the local
 * package satisfies whatever its own version, even when every package happens to be GA. A specifier
 * on a private package, aliased ones included, is the root version, which private packages follow.
 * An alias on a published package is refused.
 */
export function rewriteWorkspaceDepsByPlan(
  packageJson: MutablePackageJson,
  rule: PlanSpecifierRule,
): void {
  const exact = ignoresLevels(releaseOfRootVersion(rule.rootVersion));
  for (const field of DEP_FIELDS) {
    const deps = packageJson[field];
    if (!deps) continue;
    for (const [name, spec] of Object.entries(deps)) {
      if (typeof spec !== 'string' || !spec.startsWith('workspace:')) continue;
      const alias = /^workspace:((?:@[^/@]+\/)?[^@]+)@/.exec(spec)?.[1];
      if (alias !== undefined && rule.published.has(alias)) {
        throw new Error(
          `${packageJson.name ?? 'a manifest'} names ${alias} through the alias ${name}; a published package has its own version, not the root version an alias is written at, so name it by its own name`,
        );
      }
      const range = rule.ranges?.[name];
      deps[name] = alias
        ? `workspace:${alias}@${rule.rootVersion}`
        : range !== undefined
          ? `workspace:${range}`
          : rule.published.has(name) && !exact
            ? 'workspace:*'
            : `workspace:${rule.rootVersion}`;
    }
  }
}

/**
 * One workspace member's manifest as `set-version` writes it for `version`: a published package at
 * the version the release plan gives it, anything else at the root version, and every workspace
 * specifier from the plan. Mutates in place.
 */
export function rewriteManifestByPlan(
  packageJson: MutablePackageJson,
  options: {
    readonly version: string;
    readonly plan: Readonly<
      Record<
        string,
        { readonly version: string; readonly ranges: Readonly<Record<string, string>> }
      >
    >;
  },
): void {
  const planned = packageJson.name === undefined ? undefined : options.plan[packageJson.name];
  packageJson.version = planned?.version ?? options.version;
  rewriteWorkspaceDepsByPlan(packageJson, {
    rootVersion: options.version,
    published: new Set(Object.keys(options.plan)),
    ranges: planned?.ranges,
  });
}

/**
 * The CLI's record of the version each published package has in this release, which `init` installs
 * our packages at, as the text of its JSON file.
 */
export function releaseVersionsFile(plan: ReleasePlan): string {
  const versions = Object.fromEntries(
    Object.entries(plan)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([name, { version }]) => [name, version]),
  );
  return `${JSON.stringify(versions, null, 2)}\n`;
}

/**
 * The manifest in `text` when it pins a package with `workspace:`, else `undefined`. A tracked
 * manifest without such a pin is left unread, so a fixture that is not valid JSON on purpose does
 * not stop a version bump.
 */
export function manifestFollowingRootVersion(text: string): MutablePackageJson | undefined {
  if (!text.includes('workspace:')) return undefined;
  const packageJson: MutablePackageJson = JSON.parse(text);
  return followsRootVersion(packageJson) ? packageJson : undefined;
}

/**
 * Whether a manifest that is not a workspace member still takes the root version, as private
 * packages do. A `workspace:` specifier is the tell: project-boundary manifests (such as
 * `examples/bundle-size/src/postgres`, which exists so the emitter can resolve an import root per
 * database) name workspace packages and go stale on every bump unless swept. Fixture manifests with
 * only registry specifiers are test data and are left alone.
 */
export function followsRootVersion(packageJson: MutablePackageJson): boolean {
  for (const field of DEP_FIELDS) {
    const deps = packageJson[field];
    if (!deps) continue;
    for (const spec of Object.values(deps)) {
      if (typeof spec === 'string' && spec.startsWith('workspace:')) return true;
    }
  }
  return false;
}

/**
 * Rewrite one key of a `SKILL.md`'s frontmatter `metadata` map, leaving the
 * rest of the file untouched. Mutation is confined to the metadata block, so
 * the same words appearing in the skill's description or prose are left alone.
 *
 * The Agent Skills spec defines `name` and `description` at the top level and
 * reserves `metadata` (a string-to-string map) for everything else, so the
 * version stamp lives there rather than as a key of our own invention. The
 * value is written quoted: a version is a string, and an unquoted one would
 * parse as a number the moment a release is numbered like one.
 *
 * The stamp is what tells a consumer's `prisma skills sync` whether the copy
 * of the skill in its agent directories still describes the installed
 * packages, so the publish pipeline rewrites it with the root version on
 * every bump. A skill that has lost the key throws rather than shipping
 * an unstamped copy that no consumer can compare against.
 */
export function stampSkillMetadata(skillMd: string, key: string, value: string): string {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(skillMd)?.[1];
  if (frontmatter === undefined) throw new Error('SKILL.md has no frontmatter block');

  const lines = frontmatter.split('\n');
  const metadataAt = lines.findIndex((line) => /^metadata:\s*$/.test(line));
  if (metadataAt === -1) throw new Error('SKILL.md frontmatter has no metadata block');

  const entry = new RegExp(`^(\\s+)${key}:.*$`);
  for (let index = metadataAt + 1; index < lines.length; index++) {
    const line = lines[index];
    // The metadata map ends at the first line that is not one of its entries.
    if (line.trim() !== '' && !/^\s/.test(line)) break;
    const match = entry.exec(line);
    if (match === null) continue;
    lines[index] = `${match[1]}${key}: '${value}'`;
    return skillMd.replace(frontmatter, lines.join('\n'));
  }
  throw new Error(`SKILL.md metadata has no ${key} key to stamp`);
}

/**
 * Move an extension's version stamp in an emitted contract artefact from
 * `from` to `to`. Extension packs record their own package version in every
 * `contract.json` / `contract.d.ts` they contribute to, so the tracked
 * artefacts go stale on each bump and `fixtures:check` diffs them. Only the
 * `version` that directly follows an extension entry's `targetId` is touched;
 * every other `version` field in the artefact is left alone. Idempotent, and
 * a no-op when the stamp is not `from`.
 */
export function restampExtensionVersion(artefact: string, from: string, to: string): string {
  const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const json = new RegExp(`("targetId":\\s*"[^"]*",\\s*"version":\\s*")${escaped}(")`, 'g');
  const dts = new RegExp(
    `(readonly targetId:\\s*'[^']*';\\s*readonly version:\\s*')${escaped}(')`,
    'g',
  );
  return artefact.replace(json, `$1${to}$2`).replace(dts, `$1${to}$2`);
}

/**
 * What `set-version` writes for the tracked artefact at `path`. A migration snapshot is
 * content-addressed, and what an earlier release stored is evidence of what it wrote
 * (`test/integration/scripts/save-stored-samples.ts`), so both stay as they are.
 */
export function restampTrackedArtefact(
  path: string,
  artefact: string,
  from: string,
  to: string,
): string {
  if (/(^|\/)(migrations\/snapshots|stored-by-release)\//.test(path)) return artefact;
  return restampExtensionVersion(artefact, from, to);
}
