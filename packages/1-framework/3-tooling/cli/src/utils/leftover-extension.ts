/**
 * Whether a space the project no longer has belongs to an extension still in `extensions`, whose package no longer keeps its own migrations, or to one removed from `extensions`. Messages about its folder and its signature say different things for each.
 */
export type LeftoverExtensionKind = 'still-configured' | 'removed';

export function leftoverExtensionKind(
  space: string,
  configuredExtensionIds: ReadonlySet<string>,
): LeftoverExtensionKind {
  return configuredExtensionIds.has(space) ? 'still-configured' : 'removed';
}

/** The configured extensions' ids, from the config's `extensions`. */
export function configuredExtensionIdsOf(
  extensions: readonly { readonly id: string }[] | undefined,
): ReadonlySet<string> {
  return new Set((extensions ?? []).map(({ id }) => id));
}

/** Splits `items` by whether their extension is still configured, keeping their order, and drops an empty group. */
export function byLeftoverExtensionKind<T>(
  items: readonly T[],
  spaceOf: (item: T) => string,
  configuredExtensionIds: ReadonlySet<string>,
): readonly { readonly kind: LeftoverExtensionKind; readonly items: readonly T[] }[] {
  const kinds: readonly LeftoverExtensionKind[] = ['still-configured', 'removed'];
  return kinds
    .map((kind) => ({
      kind,
      items: items.filter(
        (item) => leftoverExtensionKind(spaceOf(item), configuredExtensionIds) === kind,
      ),
    }))
    .filter(({ items: group }) => group.length > 0);
}

/** The clause after an extension's name: "which is no longer in `extensions`", or that its package no longer keeps migrations. */
export function leftoverExtensionClause(kind: LeftoverExtensionKind, one: boolean): string {
  return kind === 'removed'
    ? `which ${one ? 'is' : 'are'} no longer in \`extensions\``
    : `whose ${one ? 'package no longer keeps its' : 'packages no longer keep their'} own migrations`;
}
