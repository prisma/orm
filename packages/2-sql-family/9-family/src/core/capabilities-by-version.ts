import type {
  DatabaseVersion,
  SuppliedCapabilityList,
} from '@internal/framework-components/control';
import {
  type CapabilitiesByVersion,
  CONNECTION,
  DATABASE,
  type DatabaseCapabilities,
} from '@internal/sql-contract/capability-providers';
import {
  type CapabilityProvider,
  capabilityKeysProvidedBy,
} from '@internal/sql-contract/family-wiring';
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

/** The index of the row a database at `databaseVersion` reads with: the newest row not newer than its version, so a version newer than every row reads as the newest. A version older than every row, or one that could not be read, reads as the oldest row; signing refuses such a database whatever its contract requires. */
function rowIndexFor(
  rows: readonly VersionRow[],
  databaseVersion: ParsedDatabaseVersion | undefined,
): number {
  if (rows.length === 0) {
    throw new InvariantError('A version table has no rows.');
  }
  if (databaseVersion === undefined) return 0;
  const notNewer = rows.filter(
    (row) => compareVersions(row.version, databaseVersion.version) <= 0,
  ).length;
  return Math.max(notNewer - 1, 0);
}

/** The database capabilities (`db.`) a database at `databaseVersion` provides, by `table`: those of the row it reads with (see `rowIndexFor`). */
export function databaseCapabilitiesProvidedByVersion(input: {
  readonly table: CapabilitiesByVersion;
  readonly databaseVersion: ParsedDatabaseVersion | undefined;
}): DatabaseCapabilities {
  const rows = rowsOf(input.table);
  return rows[rowIndexFor(rows, input.databaseVersion)]?.capabilities ?? [];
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

/** The supplied list of database capabilities for the row at `rowIndex`. A target that supplies one list per row of `rows`, oldest first and with the row's keys, as every SQL package does, names each row's list by its position, so a PostgreSQL 17 server gets `postgres17` even when several versions' lists are equal. Otherwise it is the last supplied list equal to the row. */
function versionListFor(
  rows: readonly VersionRow[],
  rowIndex: number,
  supplied: readonly SuppliedCapabilityList[],
): SuppliedCapabilityList | undefined {
  const versionLists = supplied.filter((list) => isListOf(list, DATABASE));
  const onePerRow =
    versionLists.length === rows.length &&
    versionLists.every((list, index) => sameKeys(list.keys, rows[index]?.capabilities ?? []));
  if (onePerRow) return versionLists[rowIndex];
  const provided = rows[rowIndex]?.capabilities ?? [];
  return versionLists.filter((list) => sameKeys(list.keys, provided)).at(-1);
}

/**
 * The names of the supplied lists a schema inferred from a database at `databaseVersion` includes: the supplied list of what the row it reads with provides (see `versionListFor`), then the first supplied list of connection capabilities only. The connection pick depends on supply order: a target supplies one driver list, so the first is it. `undefined` when no supplied list equals the row, as for a config that supplies no lists.
 */
export function capabilityListsFor(input: {
  readonly table: CapabilitiesByVersion;
  readonly databaseVersion: ParsedDatabaseVersion | undefined;
  readonly supplied: readonly SuppliedCapabilityList[];
}): readonly string[] | undefined {
  const rows = rowsOf(input.table);
  const version = versionListFor(rows, rowIndexFor(rows, input.databaseVersion), input.supplied);
  if (version === undefined) return undefined;
  const connection = input.supplied.find((list) => isListOf(list, CONNECTION));
  return connection === undefined ? [version.name] : [version.name, connection.name];
}
