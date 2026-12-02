// Pure helpers for `scripts/promote-release.ts`, which moves the `latest` dist-tag to a published
// release. All registry I/O lives in that script.

export interface PlannedTag {
  readonly version: string;
  readonly tag: string;
}

export interface RegistryState {
  readonly versions: readonly string[];
  readonly latest: string | undefined;
}

export interface Promotion {
  /** Packages whose `latest` moves to the release's version. */
  readonly moves: readonly { name: string; version: string; from: string | undefined }[];
  /** Packages whose `latest` is already at the release's version. */
  readonly unchanged: readonly { name: string; version: string }[];
  /** Packages the release plan puts under their level's tag, whose `latest` stays where it is. */
  readonly leveled: readonly { name: string; version: string; tag: string }[];
}

export class PromotionError extends Error {}

/**
 * What promoting a release does to each package, from the release plan and the registry. A package
 * the plan gives `latest` moves `latest` to its planned version; one the plan gives a level's tag
 * was published under that tag and is left alone. Refuses, naming them, when any package's planned
 * version is not on the registry, so a promotion changes all packages or none.
 */
export function planPromotion(
  plan: Readonly<Record<string, PlannedTag>>,
  registry: ReadonlyMap<string, RegistryState>,
): Promotion {
  const names = Object.keys(plan).sort();
  const missing = names.filter(
    (name) => !(registry.get(name)?.versions ?? []).includes(plan[name]?.version ?? ''),
  );
  if (missing.length > 0) {
    throw new PromotionError(
      [
        'These packages are not on the registry at the release version, so latest moves for none of them:',
        ...missing.map((name) => `  ${name}@${plan[name]?.version}`),
        'Publish the release first: rerun its "Publish to npm" run, or dispatch that workflow from main with dist-tag=rc and dry-run=false.',
      ].join('\n'),
    );
  }
  const moves: { name: string; version: string; from: string | undefined }[] = [];
  const unchanged: { name: string; version: string }[] = [];
  const leveled: { name: string; version: string; tag: string }[] = [];
  for (const name of names) {
    const { version, tag } = plan[name] ?? { version: '', tag: '' };
    const from = registry.get(name)?.latest;
    if (tag !== 'latest') leveled.push({ name, version, tag });
    else if (from === version) unchanged.push({ name, version });
    else moves.push({ name, version, from });
  }
  return { moves, unchanged, leveled };
}

export function formatPromotion(promotion: Promotion, dryRun: boolean): string {
  const verb = dryRun ? 'would move' : 'moves';
  return [
    ...promotion.moves.map(
      ({ name, version, from }) => `${name}: latest ${verb} ${from ?? '(none)'} -> ${version}`,
    ),
    ...promotion.unchanged.map(({ name, version }) => `${name}: latest is already ${version}`),
    ...promotion.leveled.map(
      ({ name, version, tag }) => `${name}: ${version} is under ${tag}; latest stays`,
    ),
    `${promotion.moves.length} to move, ${promotion.unchanged.length} already there, ${promotion.leveled.length} under a level's tag.`,
  ].join('\n');
}
