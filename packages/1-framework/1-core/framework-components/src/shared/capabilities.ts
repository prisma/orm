import { sortedCapabilityKeys } from '@internal/contract/hashing';

/** Capabilities as a list of keys, each the provider's namespace and a flag, such as `db.returning`. */
export type CapabilityKeys = readonly string[];

function keysDeclaredBy(contributor: { readonly capabilities?: unknown }): readonly string[] {
  const declared = contributor.capabilities;
  if (!Array.isArray(declared)) return [];
  return declared.filter((key): key is string => typeof key === 'string');
}

/**
 * `base` with the capability keys each contributor declares added, sorted and without duplicates. A contributor whose `capabilities` is not a list contributes nothing, and an entry that is not a string is skipped.
 */
export function mergeCapabilityKeys(
  base: CapabilityKeys,
  contributors: ReadonlyArray<{ readonly capabilities?: unknown }>,
): CapabilityKeys {
  return sortedCapabilityKeys([...base, ...contributors.flatMap(keysDeclaredBy)]);
}
