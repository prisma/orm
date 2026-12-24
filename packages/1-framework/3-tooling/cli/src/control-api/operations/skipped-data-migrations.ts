import type { AggregateContractSpace } from '@internal/migration-tools/aggregate-loading';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import type { OnDiskMigrationPackage } from '@internal/migration-tools/migration-reading';

/** A migration that changes only data and that no route `db migrate` takes to the target runs. */
export interface SkippedDataMigration {
  readonly dirName: string;
  readonly dirPath: string;
  /** The invariants it provides; with none, no ref can require it. */
  readonly invariants: readonly string[];
}

/** Whether a migration starts and ends at one contract and has a `data` operation, so `db migrate` runs it only for an invariant it provides (ADR 208). */
function changesOnlyData({ metadata, ops }: OnDiskMigrationPackage): boolean {
  return (
    (metadata.from ?? EMPTY_CONTRACT_HASH) === metadata.to &&
    ops.some((op) => op.operationClass === 'data')
  );
}

function skipped({ dirName, dirPath, metadata }: OnDiskMigrationPackage): SkippedDataMigration {
  return { dirName, dirPath, invariants: metadata.providedInvariants };
}

/** The migration in `dirName`, when it changes only data and a deploy that requires `required` does not run it. */
export function dataMigrationNotRequired(
  space: Pick<AggregateContractSpace, 'packages'>,
  dirName: string,
  required: readonly string[],
): SkippedDataMigration | undefined {
  const found = space.packages.find((pkg) => pkg.dirName === dirName);
  if (found === undefined || !changesOnlyData(found)) return undefined;
  return found.metadata.providedInvariants.some((id) => required.includes(id))
    ? undefined
    : skipped(found);
}

/**
 * The migrations at the target's contract that change only data, that the database has not had and no ref requires, so nobody has asked for them to run anywhere. One that some ref requires is left out: the team has said where it runs, and naming it on every other database would warn in a healthy project.
 */
export function forgottenDataMigrations(args: {
  readonly space: Pick<AggregateContractSpace, 'packages' | 'refs'>;
  readonly targetHash: string;
  /** The invariants the database's contract signature records. */
  readonly recorded: readonly string[];
  /** The hashes of the migrations the route runs, whose invariants the signature then records. */
  readonly route: readonly string[];
}): readonly SkippedDataMigration[] {
  const { space, targetHash } = args;
  const route = new Set(args.route);
  const settled = new Set([
    ...args.recorded,
    ...Object.values(space.refs).flatMap((ref) => ref.invariants),
    ...space.packages
      .filter((pkg) => route.has(pkg.metadata.migrationHash))
      .flatMap((pkg) => pkg.metadata.providedInvariants),
  ]);
  return space.packages
    .filter(
      (pkg) =>
        pkg.metadata.to === targetHash &&
        changesOnlyData(pkg) &&
        !pkg.metadata.providedInvariants.some((id) => settled.has(id)),
    )
    .map(skipped);
}
