import type { AggregateContractSpace } from '@internal/migration-tools/aggregate-loading';
import {
  isDataOnlyMigration,
  type OnDiskMigrationPackage,
} from '@internal/migration-tools/migration-reading';

/** A data-only migration that a deploy does not run. */
export interface SkippedDataMigration {
  readonly dirName: string;
  readonly dirPath: string;
  /** The invariants it provides that the database would still lack; empty when it provides none, so no ref can require it. */
  readonly missing: readonly string[];
  /** Whether the database has had some of its data changes, so a database has applied it. */
  readonly partlyRecorded: boolean;
  /** The refs, other than the one the deploy goes to, that require an invariant in `missing`, sorted. */
  readonly requiredBy: readonly string[];
  /** Whether the deploy moves the database past the migration's contract, after which the migration cannot run there. */
  readonly leftBehind: boolean;
}

/** The migration in `dirName`, when it is data-only and a deploy that requires `required` does not run it. */
export function skippedByRef(
  space: Pick<AggregateContractSpace, 'packages'>,
  dirName: string,
  required: readonly string[],
): SkippedDataMigration | undefined {
  const found = space.packages.find((pkg) => pkg.dirName === dirName);
  if (found === undefined || !isDataOnlyMigration(found.metadata, found.ops)) return undefined;
  const { providedInvariants } = found.metadata;
  if (providedInvariants.some((id) => required.includes(id))) return undefined;
  return {
    dirName,
    dirPath: found.dirPath,
    missing: providedInvariants,
    partlyRecorded: false,
    requiredBy: [],
    leftBehind: false,
  };
}

export interface DeployRoute {
  /** The contract the database's signature names; undefined for a database with no signature. */
  readonly databaseHash: string | undefined;
  readonly targetHash: string;
  /** The ref the deploy goes to, when it goes to one. */
  readonly refName: string | undefined;
  /** The invariants the database's signature records. */
  readonly recorded: readonly string[];
  /** The application's migrations the deploy runs. */
  readonly migrations: readonly {
    readonly migrationHash: string;
    readonly from: string;
    readonly to: string;
  }[];
}

/**
 * The data-only migrations a deploy passes by whose data changes the database would still lack: those at the target's contract, and those at each contract the deploy takes a signed database away from. A database with no signature is judged only at the target, because a new database holds no rows an earlier data change could have been meant for.
 *
 * Ids are compared one by one, as the router compares them. With no ref named, a migration some ref requires is left out: that ref's deploys run it, and every development database would warn about it otherwise.
 */
export function skippedDataMigrations(
  space: Pick<AggregateContractSpace, 'packages' | 'refs'>,
  route: DeployRoute,
): readonly SkippedDataMigration[] {
  const { databaseHash, targetHash, refName } = route;
  const contracts = new Set([
    targetHash,
    ...(databaseHash === undefined
      ? []
      : [databaseHash, ...route.migrations.flatMap(({ from, to }) => [from, to])]),
  ]);
  const runs = new Set(route.migrations.map(({ migrationHash }) => migrationHash));
  const held = new Set([
    ...route.recorded,
    ...space.packages
      .filter(({ metadata }) => runs.has(metadata.migrationHash))
      .flatMap(({ metadata }) => metadata.providedInvariants),
  ]);
  const isPassedBy = ({ metadata, ops }: OnDiskMigrationPackage) =>
    contracts.has(metadata.to) &&
    !runs.has(metadata.migrationHash) &&
    isDataOnlyMigration(metadata, ops);

  return space.packages.filter(isPassedBy).flatMap(({ dirName, dirPath, metadata }) => {
    const provided = metadata.providedInvariants;
    const missing = provided.filter((id) => !held.has(id));
    if (provided.length > 0 && missing.length === 0) return [];
    const requiredBy = Object.entries(space.refs)
      .filter(([, ref]) => ref.invariants.some((id) => missing.includes(id)))
      .map(([name]) => name)
      .sort();
    if (refName === undefined ? requiredBy.length > 0 : requiredBy.includes(refName)) return [];
    return [
      {
        dirName,
        dirPath,
        missing,
        partlyRecorded: missing.length < provided.length,
        requiredBy,
        leftBehind: metadata.to !== targetHash,
      },
    ];
  });
}
