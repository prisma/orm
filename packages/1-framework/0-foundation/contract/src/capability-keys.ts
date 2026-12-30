import { compareCodeUnits } from './canonicalization-storage-sort';

/** `keys` sorted in UTF-16 code-unit order, without duplicates: a contract's `requiredCapabilities` as every authoring path writes it and the profile hash covers it. */
export function sortedCapabilityKeys(keys: Iterable<string>): readonly string[] {
  return [...new Set(keys)].sort(compareCodeUnits);
}
