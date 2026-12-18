import type { Contract } from '@internal/contract/types';
import type {
  DatabaseCapabilitiesNotProvided,
  DatabaseCapabilitiesNotProvidedFinding,
  DatabaseVersion,
  DiffableNode,
} from '@internal/framework-components/control';
import type {
  CapabilitiesByVersion,
  DatabaseCapabilities,
} from '@internal/sql-contract/capability-providers';
import { DATABASE } from '@internal/sql-contract/capability-providers';
import { capabilityKeysProvidedBy } from '@internal/sql-contract/family-wiring';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { SqlSchemaIRNode } from '@internal/sql-schema-ir/types';
import { InvariantError } from '@internal/utils/invariant-error';

/** The code of a verification that failed because the database does not provide a capability the contract requires of it. */
export const VERIFY_CODE_DATABASE_CAPABILITIES_NOT_PROVIDED =
  'CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED';

/**
 * What the introspected `schema` shows the database does not provide of what `contract` requires of it, or `undefined` when it provides it all.
 */
export type SqlDatabaseCapabilitiesNotProvidedFn = (input: {
  readonly contract: Contract<SqlStorage>;
  readonly schema: SqlSchemaIRNode;
}) => DatabaseCapabilitiesNotProvided | undefined;

/** The node kind of the issue's subject. The family classifies it itself, so no target's classifier needs to know it. */
export const DATABASE_CAPABILITIES_NODE_KIND = 'database-capabilities';

/**
 * The capabilities the contract requires of the database, as the subject of the issue that reports them not provided. The issue holds only this expected side: an issue with no expected node is an extra, which a check across contract spaces drops from each space's result as an element some other space may own.
 */
export class DatabaseCapabilitiesNode implements DiffableNode {
  readonly nodeKind = DATABASE_CAPABILITIES_NODE_KIND;
  readonly id = 'requiredCapabilities';

  constructor() {
    Object.freeze(this);
  }

  isEqualTo(other: DiffableNode): boolean {
    return other.nodeKind === this.nodeKind;
  }

  children(): readonly DiffableNode[] {
    return [];
  }
}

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
function compareVersions(a: readonly number[], b: readonly number[]): number {
  for (let index = 0; index < Math.max(a.length, b.length); index++) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

interface VersionRow {
  /** The row's key as written: a number for a whole major version, as findings show it. */
  readonly label: DatabaseVersion;
  readonly version: readonly number[];
  readonly capabilities: DatabaseCapabilities;
}

function rowsOf(table: CapabilitiesByVersion): readonly VersionRow[] {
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

function firstRowIndexWith(rows: readonly VersionRow[], key: string): number | undefined {
  const index = rows.findIndex((row) => row.capabilities.some((provided) => provided === key));
  return index === -1 ? undefined : index;
}

function missingFinding(
  required: readonly string[],
  rows: readonly VersionRow[],
  databaseVersion: string,
  rowIndex: number,
): DatabaseCapabilitiesNotProvidedFinding | undefined {
  const missing = required
    .flatMap((capability) => {
      const firstIndex = firstRowIndexWith(rows, capability);
      return firstIndex === undefined || firstIndex <= rowIndex ? [] : [{ capability, firstIndex }];
    })
    .sort((a, b) => a.firstIndex - b.firstIndex)
    .map(({ capability, firstIndex }) => ({
      capability,
      firstVersion: rows[firstIndex]?.label ?? firstIndex,
    }));
  return missing.length === 0
    ? undefined
    : { kind: 'missing-capabilities', databaseVersion, capabilities: missing };
}

function unrecognizedFinding(
  required: readonly string[],
  rows: readonly VersionRow[],
): DatabaseCapabilitiesNotProvidedFinding | undefined {
  const unrecognized = required.filter(
    (capability) => firstRowIndexWith(rows, capability) === undefined,
  );
  return unrecognized.length === 0
    ? undefined
    : { kind: 'unrecognized-capabilities', capabilities: unrecognized };
}

function versionFinding(
  database: string,
  required: readonly string[],
  rows: readonly VersionRow[],
  databaseVersion: ParsedDatabaseVersion,
): DatabaseCapabilitiesNotProvidedFinding | undefined {
  const rowIndex = rows.reduce(
    (found, row, index) =>
      compareVersions(row.version, databaseVersion.version) <= 0 ? index : found,
    -1,
  );
  if (rowIndex !== -1) return missingFinding(required, rows, databaseVersion.label, rowIndex);
  const oldest = rows[0];
  if (oldest === undefined) {
    throw new InvariantError(`The table of ${database} versions has no rows.`);
  }
  return {
    kind: 'older-than-supported',
    databaseVersion: databaseVersion.label,
    oldestSupported: oldest.label,
  };
}

/**
 * What a database at `databaseVersion` does not provide of the database capabilities (`db.`) a contract requires, by `table`, or `undefined` when it provides them all. The database's version is read with the newest row not newer than it, and a version newer than every row with the newest. A `db.` key no row provides is not provided by any version. The connection's (`conn.`) are the client's to check against its adapter and driver. "First available in" holds because each row of a table holds every key of the row before it.
 */
export function databaseCapabilitiesNotProvidedByVersion(input: {
  /** The database's name as messages write it, such as `PostgreSQL`. */
  readonly database: string;
  readonly table: CapabilitiesByVersion;
  /** The contract's required capabilities. */
  readonly required: readonly string[];
  /** The database's version, or `undefined` when it could not be read. */
  readonly databaseVersion: ParsedDatabaseVersion | undefined;
  /** The statement that reports the database's version, which a finding names when the version could not be read. */
  readonly versionQuery: string;
}): DatabaseCapabilitiesNotProvided | undefined {
  const required = capabilityKeysProvidedBy(input.required, DATABASE);
  const rows = rowsOf(input.table);
  const [first, ...rest] = [
    input.databaseVersion === undefined
      ? { kind: 'version-not-read' as const, versionQuery: input.versionQuery }
      : versionFinding(input.database, required, rows, input.databaseVersion),
    unrecognizedFinding(required, rows),
  ].filter((finding) => finding !== undefined);
  return first === undefined ? undefined : { database: input.database, findings: [first, ...rest] };
}

/**
 * The database capabilities (`db.`) a database at `databaseVersion` provides, by `table`: the newest row not newer than its version, the newest row for a version newer than every row, and the oldest row for a version older than every row or one that could not be read, since each row holds every key of the row before it.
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
