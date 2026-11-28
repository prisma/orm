import type {
  DatabaseCapabilitiesNotProvided,
  DatabaseCapabilitiesNotProvidedFinding,
} from '@internal/framework-components/control';
import { DATABASE } from '@internal/sql-contract/capability-providers';
import { InternalError } from '@internal/utils/internal-error';
import { ownEntry } from './own-entry';
import { type CapabilitiesByVersion, postgresCapabilitiesByVersion } from './server-version';

type RequiredCapabilities = Readonly<Record<string, Readonly<Record<string, boolean>>>>;

const POSTGRES_VERSION_QUERY = 'SHOW server_version_num';

function versionsOf(table: CapabilitiesByVersion): readonly number[] {
  return Object.keys(table)
    .map(Number)
    .sort((a, b) => a - b);
}

/** The major version of a `server_version_num`: 9 for 9.6, 15 for 15.4. */
function majorOf(serverVersionNumber: number): number {
  return Math.floor(serverVersionNumber / 10000);
}

/** A `server_version_num` as PostgreSQL writes its version: `15.4`, or `9.6` before PostgreSQL 10. */
function versionText(serverVersionNumber: number): string {
  const major = majorOf(serverVersionNumber);
  return serverVersionNumber >= 100000
    ? `${major}.${serverVersionNumber % 10000}`
    : `${major}.${Math.floor(serverVersionNumber / 100) % 100}`;
}

/** The table's version whose row describes the server: the newest one not newer than it. */
function rowVersionOf(
  serverVersionNumber: number,
  table: CapabilitiesByVersion,
): number | undefined {
  const major = majorOf(serverVersionNumber);
  return versionsOf(table)
    .filter((version) => version <= major)
    .at(-1);
}

function firstVersionWith(table: CapabilitiesByVersion, flag: string): number | undefined {
  return versionsOf(table).find((version) => ownEntry(table[version]?.[DATABASE], flag) === true);
}

function databaseFlagsRequired(capabilities: RequiredCapabilities): readonly string[] {
  return Object.entries(capabilities[DATABASE] ?? {})
    .filter(([, required]) => required)
    .map(([flag]) => flag);
}

function versionFinding(
  required: readonly string[],
  table: CapabilitiesByVersion,
  serverVersionNumber: number | undefined,
): DatabaseCapabilitiesNotProvidedFinding | undefined {
  if (serverVersionNumber === undefined) {
    return { kind: 'version-not-read', versionQuery: POSTGRES_VERSION_QUERY };
  }
  const databaseVersion = versionText(serverVersionNumber);
  const rowVersion = rowVersionOf(serverVersionNumber, table);
  if (rowVersion === undefined) {
    const oldestSupported = versionsOf(table)[0];
    if (oldestSupported === undefined) {
      throw new InternalError('The table of PostgreSQL versions has no rows.');
    }
    return { kind: 'older-than-supported', databaseVersion, oldestSupported };
  }
  const missing = required
    .flatMap((flag) => {
      const firstVersion = firstVersionWith(table, flag);
      return firstVersion === undefined || firstVersion <= rowVersion
        ? []
        : [{ capability: `${DATABASE}.${flag}`, firstVersion }];
    })
    .sort((a, b) => a.firstVersion - b.firstVersion);
  return missing.length === 0
    ? undefined
    : { kind: 'missing-capabilities', databaseVersion, capabilities: missing };
}

/**
 * What a PostgreSQL server at `serverVersionNumber` does not provide of the database capabilities (`db.`) a contract requires, by `table`, or `undefined` when it provides them all. The connection's (`conn.`) are the client's to check against its adapter and driver. A `db.` flag no row of `table` turns on is not checked here: reading the contract refuses it. "First available in" holds because each row of the table holds every flag of the row before it.
 */
export function postgresDatabaseCapabilitiesNotProvided(input: {
  readonly capabilities: RequiredCapabilities;
  readonly table: CapabilitiesByVersion;
  readonly serverVersionNumber: number | undefined;
}): DatabaseCapabilitiesNotProvided | undefined {
  const finding = versionFinding(
    databaseFlagsRequired(input.capabilities),
    input.table,
    input.serverVersionNumber,
  );
  return finding === undefined ? undefined : { database: 'PostgreSQL', findings: [finding] };
}

/** What a PostgreSQL server at `serverVersionNumber` does not provide of `capabilities`, by PostgreSQL's table. */
export function postgresDatabaseCapabilitiesNotProvidedByTable(
  capabilities: RequiredCapabilities,
  serverVersionNumber: number | undefined,
): DatabaseCapabilitiesNotProvided | undefined {
  return postgresDatabaseCapabilitiesNotProvided({
    capabilities,
    table: postgresCapabilitiesByVersion,
    serverVersionNumber,
  });
}
