import { postgresCapabilitiesByVersion } from '@internal/target-postgres/server-version';
import { describe, expect, it } from 'vitest';
import { capabilityMixins } from '../src/contract/capability-mixins';

function versionParts(key: string): readonly number[] {
  return key.split('.').map(Number);
}

function compareVersions(a: readonly number[], b: readonly number[]): number {
  for (let index = 0; index < Math.max(a.length, b.length); index++) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

const sorted = (keys: readonly string[]) => [...keys].sort();

/**
 * `contract infer` names a database's version list by its position: the SQL family's `capabilityListsFor` takes the supplied list at the index of the version table's row the database reads with. That holds only while this package supplies one list per row, oldest first, with the row's keys.
 */
describe('the capability lists this package supplies', () => {
  it("supply one version list per row of the PostgreSQL version table, oldest first, with the row's keys", () => {
    const rows = Object.entries(postgresCapabilitiesByVersion)
      .sort(([a], [b]) => compareVersions(versionParts(a), versionParts(b)))
      .map(([, keys]) => sorted(keys));
    const versionLists = capabilityMixins
      .filter(({ keys }) => keys.length > 0 && keys.every((key) => key.startsWith('db.')))
      .map(({ keys }) => sorted(keys));

    expect(versionLists).toEqual(rows);
  });
});
