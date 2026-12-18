import type {
  DatabaseVersion,
  SuppliedCapabilityList,
} from '@internal/framework-components/control';
import {
  type CapabilitiesByVersion,
  type CapabilityProvider,
  CONNECTION,
  DATABASE,
  type DatabaseCapabilities,
} from '@internal/sql-contract/capability-providers';
import { capabilityKeysProvidedBy } from '@internal/sql-contract/family-wiring';
import { InvariantError } from '@internal/utils/invariant-error';

/** A database's version as numbers, most significant first (`[8, 4, 3]`), and as it is written (`8.4.3`). */
export interface ParsedDatabaseVersion {
  readonly version: readonly number[];
  readonly label: string;
}

const LEADING_VERSION = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?/;

/** The leading version numbers of `text`, such as a database's version text (`10.11.6-MariaDB-1`) or a key of a version table (`'8.4'`), or `undefined` when it does not start with one. */
export function parseDatabaseVersion(text: string): ParsedDatabaseVersion | undefined {
  const match = LEADING_VERSION.exec(text);
  if (match === null) return undefined;
  const version = match
    .slice(1)
    .filter((part) => part !== undefined)
    .map(Number);
  return { version, label: version.join('.') };
}

/** Compares two versions part by part, a missing part counting as 0. */
export function compareVersions(a: readonly number[], b: readonly number[]): number {
  for (let index = 0; index < Math.max(a.length, b.length); index++) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

export interface VersionRow {
  /** The row's key as written: a number for a whole major version, as findings show it. */
  readonly label: DatabaseVersion;
  readonly version: readonly number[];
  readonly capabilities: DatabaseCapabilities;
}

/** The rows of a version table, oldest first. */
export function rowsOf(table: CapabilitiesByVersion): readonly VersionRow[] {
  return Object.entries(table)
    .map(([key, capabilities]): VersionRow => {
      const parsed = parseDatabaseVersion(key);
      if (parsed === undefined) {
        throw new InvariantError(`A version table has a row "${key}" that is not a version.`);
      }
      return {
        label: /^\d+$/.test(key) ? Number(key) : key,
        version: parsed.version,
        capabilities,
      };
    })
    .sort((a, b) => compareVersions(a.version, b.version));
}

/**
 * The database capabilities (`db.`) a database at `databaseVersion` provides, by `table`: the newest row not newer than its version, so a version newer than every row reads as the newest. A version older than every row, or one that could not be read, reads as the oldest row; signing refuses such a database whatever its contract requires.
 */
export function databaseCapabilitiesProvidedByVersion(input: {
  readonly table: CapabilitiesByVersion;
  readonly databaseVersion: ParsedDatabaseVersion | undefined;
}): DatabaseCapabilities {
  const rows = rowsOf(input.table);
  const { databaseVersion } = input;
  const notNewer =
    databaseVersion === undefined
      ? []
      : rows.filter((row) => compareVersions(row.version, databaseVersion.version) <= 0);
  const row = notNewer.at(-1) ?? rows[0];
  if (row === undefined) {
    throw new InvariantError('A version table has no rows.');
  }
  return row.capabilities;
}

function isListOf(list: SuppliedCapabilityList, provider: CapabilityProvider): boolean {
  return (
    list.keys.length > 0 &&
    capabilityKeysProvidedBy(list.keys, provider).length === list.keys.length
  );
}

function sameKeys(a: readonly string[], b: readonly string[]): boolean {
  const set = new Set(a);
  return set.size === new Set(b).size && b.every((key) => set.has(key));
}

/**
 * The names of the supplied lists a schema inferred from a database includes, as `init` writes them: the first list of database capabilities equal to `provided`, what the database's version provides, then the first list of connection capabilities, which names the connection of the target's driver. Lists of equal keys name the same requirement, so where a target supplies its version lists oldest first, the name is that of the oldest version providing the list. `undefined` when no supplied list equals `provided`, as for a config that supplies no lists.
 */
export function capabilityListsFor(input: {
  readonly provided: readonly string[];
  readonly supplied: readonly SuppliedCapabilityList[];
}): readonly string[] | undefined {
  const version = input.supplied.find(
    (list) => isListOf(list, DATABASE) && sameKeys(list.keys, input.provided),
  );
  if (version === undefined) return undefined;
  const connection = input.supplied.find((list) => isListOf(list, CONNECTION));
  return connection === undefined ? [version.name] : [version.name, connection.name];
}
