/**
 * Read-only preview core for `migrate --dry-run`: computes the migration path through the same planSpacePath seam the real apply uses, stopping before any write boundary.
 */

import type { PrismaConfig } from '@internal/config/config-types';
import type { ChangeStrategy, LeftoverSignature } from '@internal/framework-components/control';
import type { ContractSpaceAggregate } from '@internal/migration-tools/aggregate-loading';
import {
  type PerSpacePlan,
  spacesInApplyOrder,
} from '@internal/migration-tools/aggregate-planning';
import {
  contractHashAtSignature,
  signaturesOutsideAggregate,
} from '@internal/migration-tools/aggregate-verification';
import { MigrationToolsError } from '@internal/migration-tools/errors';
import { readRefs } from '@internal/migration-tools/ref-files';
import { isLiveSignatureRef } from '@internal/migration-tools/ref-resolution';
import type { NamedRef, Refs } from '@internal/migration-tools/refs';
import { castAs } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import { notOk, ok, type Result } from '@internal/utils/result';
import type { CliStructuredError } from '../../utils/cli-errors';
import {
  closeQuietly,
  migrationDirResolutionFor,
  resolveMigrationPaths,
} from '../../utils/command-helpers';
import { toDeclaredExtensionsFromRaw } from '../../utils/extension-pack-inputs';
import { configuredExtensionIdsOf } from '../../utils/leftover-extension';
import { errorPermitPolicyChangeNeedsRef } from '../../utils/policy-errors';
import type { CliInvocation } from '../../utils/printed-command';
import { snapshotVerifierFor } from '../../utils/snapshot-content-verification';
import { createControlClient } from '../client';
import type {
  CreateControlClient,
  MigratePathDecision,
  MigrateTarget,
  PerSpaceExecutionEntry,
} from '../types';
import { errorFromCaught } from './caught-errors';
import {
  buildReadAggregate,
  refuseContractSpaceIntegrity,
} from './contract-space-aggregate-loader';
import { contractStoringOfConfig } from './contract-storing';
import { checkRunPolicies, databasePoliciesInForce } from './database-policies';
import { refuseUnknownInvariants } from './invariants';
import {
  migratePathDecisionOf,
  neverPlannedSpaceFailure,
  planEverySpace,
  refuseForbiddenMigrations,
  refuseMigrationsThatCannotApply,
  runnerScheduleOf,
  type SpacePathOutcome,
  unreachableSpaceFailure,
  unsatisfiableSpaceFailure,
} from './migrate';
import { appSpaceOf, databasePositionOf } from './plan-arguments';
import { requireDatabaseToRead, resolveContractRef } from './ref-resolution';
import { buildPerSpaceBreakdown, collectOrdered } from './run-migration';

/**
 * One migration that will run in a `migrate --dry-run` preview, in execution order.
 */
export interface MigrateShowMigration {
  readonly spaceId: string;
  readonly dirName: string;
  readonly migrationHash: string;
  readonly from: string;
  readonly to: string;
}

/** The target a dry run resolved, as `db migrate` resolves it before it checks the database's policies. */
export interface ResolvedDryRunTarget {
  readonly aggregate: ContractSpaceAggregate;
  readonly targetHash: string;
  /** The ref `--to` named, when it named one. */
  readonly targetRefName: string | undefined;
  /** True when `--to` was omitted or `@contract`, so the run applies the emitted contract. */
  readonly targetsEmittedContract: boolean;
}

export interface ExecuteMigrateShowPlanOptions<TFailure = never> {
  readonly config: PrismaConfig;
  /** Directory the command was invoked from. */
  readonly cwd: string;
  readonly db?: string;
  readonly to?: string;
  /** Consents to the ref's declared policies, as `db migrate --permit-policy-change` would. */
  readonly permitPolicyChange?: boolean;
  /** The command line printed advice repeats. */
  readonly invocation: CliInvocation;
  /** Client factory used when the plan needs the live DB signature; defaults to the real client. */
  readonly createClient?: CreateControlClient;
  /**
   * Invoked once, after refs/aggregate/--to resolution succeeds and before any DB connection —
   * exactly where the CLI renders its styled header today.
   */
  /**
   * The command's own checks of the resolved target, made where `db migrate` makes them: after the
   * target is resolved and before the database's policies and the migrations are checked.
   */
  readonly checkResolvedTarget?: (target: ResolvedDryRunTarget) => Promise<Result<void, TFailure>>;
  readonly onPreflightComplete?: (ctx: {
    readonly configPath: string;
    readonly migrationsRelative: string;
    readonly dbConnection: unknown | undefined;
  }) => void;
}

export interface MigrateShowPlanSuccess {
  readonly aggregate: ContractSpaceAggregate;
  readonly contractHash: string;
  readonly migrations: readonly MigrateShowMigration[];
  /** Each space with a plan, and the operations it would run, in the order `db migrate` would run them. */
  readonly perSpace: readonly PerSpaceExecutionEntry[];
  /** How the application space's path was chosen, as `db migrate` would choose it. */
  readonly pathDecision?: MigratePathDecision;
  /** The storage hash the application space's path ends at. */
  readonly targetHash: string;
  /** The ref `--to` named, when it named one. */
  readonly targetRefName?: string;
  /** The contract the database's signature names for the application space; undefined when it has none. */
  readonly databaseContract?: string;
  /** The invariants the database's contract signature records for the application space. */
  readonly databaseInvariants: readonly string[];
  readonly summary: string;
  /** The signature hash, or the empty contract, of each space. */
  readonly databaseSignatureHashBySpace: ReadonlyMap<string, string>;
  /** The signatures of spaces the project no longer has that `db migrate` would remove, when the preview read the database's signatures and the real run would call the runner: migrations would run, or the database's policies would be recorded. */
  readonly signaturesToRemove?: readonly LeftoverSignature[];
}

/** Refuses a dry run with no database to read, or no driver to read it with. */
export function refuseDryRunWithoutDatabase(
  options: Pick<ExecuteMigrateShowPlanOptions, 'config' | 'db' | 'to' | 'invocation'>,
): CliStructuredError | null {
  return requireDatabaseToRead({
    to: options.to,
    dbConnection: options.db ?? options.config.db?.connection,
    hasDriver: options.config.driver !== undefined,
    commandName: 'db migrate --dry-run',
    rerunArgs: options.invocation.rerunArgs,
    why: "db migrate --dry-run previews the run from where the database is, so it reads the database's contract signature.",
  });
}

/**
 * Computes the path through the SAME seam as `executeMigrate`:
 * - `readAllSignatures()` for where each space starts, preserving
 *   the full signature including `invariants` (not just `storageHash`).
 * - `planSpacePath()` (shared with `executeMigrate`) for per-space path selection,
 *   which feeds `resolveRecordedPath()` with the same target hash, target invariants,
 *   and current signature as the real apply path uses.
 *
 * Returns BEFORE any write boundary (`runMigration` / signature / DDL). No
 * DB state is mutated.
 */
export async function executeMigrateShowPlan<TFailure = never>(
  options: ExecuteMigrateShowPlanOptions<TFailure>,
): Promise<Result<MigrateShowPlanSuccess, CliStructuredError | TFailure>> {
  const config = options.config;
  const storing = contractStoringOfConfig(config);
  if (!storing.ok) return storing;
  const { configPath, migrationsDir, migrationsRelative, refsDir } = resolveMigrationPaths(
    config,
    options.cwd,
  );

  const dbConnection = options.db ?? config.db?.connection;
  const driver = config.driver;
  const liveTarget = isLiveSignatureRef(options.to);

  const missingDb = refuseDryRunWithoutDatabase(options);
  if (missingDb) {
    return notOk(missingDb);
  }
  if (driver === undefined) {
    throw new InvariantError('A database is required only with a driver configured');
  }

  let allRefs: Refs = {};
  try {
    allRefs = await readRefs(refsDir);
  } catch (error) {
    if (MigrationToolsError.is(error)) {
      return notOk(error);
    }
    throw error;
  }

  const verifySnapshotContent = snapshotVerifierFor(config);
  const loaded = await buildReadAggregate(config, {
    migrationsDir,
    ...ifDefined('verifySnapshotContent', verifySnapshotContent),
  });
  if (!loaded.ok) {
    return notOk(loaded.failure);
  }
  const { aggregate, contractHash, storageNameOf, accessChangesOf, databaseConfigLocation } =
    loaded.value;
  const integrityFailure = refuseContractSpaceIntegrity(
    aggregate,
    {
      declaredExtensions: toDeclaredExtensionsFromRaw(
        castAs<ReadonlyArray<unknown>>(config.extensions ?? []),
      ),
      checkContracts: true,
    },
    migrationsDir,
    configuredExtensionIdsOf(config.extensions),
  );
  if (integrityFailure) {
    return notOk(integrityFailure);
  }
  const appGraph = aggregate.app.graph();

  // Resolve the --to target (defaults to the on-disk contract, same as migrate).
  // Also capture the ref's invariants so planSpacePath feeds resolveRecordedPath the
  // same target invariants that real migrate would use (refInvariants ?? headRef.invariants).
  let targetHash: string = contractHash;
  let refInvariants: readonly string[] | undefined;
  let namedRef: NamedRef | undefined;
  let targetsEmittedContract = !liveTarget;
  const refContext = {
    graph: appGraph,
    refs: allRefs,
    contractHash,
    migrationDirResolution: migrationDirResolutionFor(config, options.cwd),
  };
  if (options.to && !liveTarget) {
    const toResult = resolveContractRef(options.to, refContext);
    if (!toResult.ok) {
      return notOk(toResult.failure);
    }
    targetHash = toResult.value.hash;
    targetsEmittedContract = toResult.value.provenance.kind === 'reserved-contract';
    if (toResult.value.provenance.kind === 'ref') {
      const refName = toResult.value.provenance.refName;
      const refEntry = allRefs[refName];
      if (refEntry) {
        refInvariants = refEntry.invariants;
        namedRef = { name: refName, ...refEntry };
      }
    }
  }

  if (options.permitPolicyChange === true && namedRef === undefined) {
    return notOk(errorPermitPolicyChangeNeedsRef({ command: 'db migrate', to: options.to }));
  }

  options.onPreflightComplete?.({
    configPath,
    migrationsRelative,
    dbConnection,
  });

  type DatabaseSignature = {
    readonly storageHash: string;
    readonly invariants: readonly string[];
  };
  let databaseSignatures: ReadonlyMap<string, DatabaseSignature> | undefined;
  let outcomes: ReadonlyMap<string, SpacePathOutcome> | undefined;
  let changeInForce: readonly ChangeStrategy[] | undefined;
  let writesPolicies = false;
  const client = (options.createClient ?? createControlClient)({
    family: config.family,
    target: config.target,
    adapter: config.adapter,
    driver,
    extensions: config.extensions ?? [],
  });
  try {
    await client.connect(dbConnection);
    const allSignatures = await client.readAllSignatures();
    databaseSignatures = allSignatures;
    const appSignature = allSignatures.get(aggregate.app.spaceId);
    if (liveTarget) {
      targetHash = contractHashAtSignature(appSignature);
    }
    const inForce = databasePoliciesInForce(
      await client.readDatabaseConfig(),
      databaseConfigLocation,
    );
    changeInForce = inForce.change;
    // The full signature records (storageHash + invariants) feed the path search, and are checked
    // against their graphs, exactly as db migrate does.
    const checked = await planEverySpace({
      aggregate,
      appTarget: { hash: targetHash, invariants: refInvariants, refName: namedRef?.name },
      storageNameOf,
      accessChangesOf,
      signatures: allSignatures,
      migrationsDir,
      invocation: options.invocation,
      readLedger: (spaceId) => client.readLedger(spaceId),
      change: inForce.change,
    });
    if (!checked.ok) {
      return notOk(checked.failure);
    }
    if (namedRef !== undefined && namedRef.invariants.length > 0) {
      const unknownInvariants = refuseUnknownInvariants({
        graph: appGraph,
        signatureInvariants: appSignature?.invariants ?? [],
        refInvariants: namedRef.invariants,
        refName: namedRef.name,
      });
      if (unknownInvariants) {
        return notOk(unknownInvariants);
      }
    }
    if (options.checkResolvedTarget !== undefined) {
      const checkedTarget = await options.checkResolvedTarget({
        aggregate,
        targetHash,
        targetRefName: namedRef?.name,
        targetsEmittedContract,
      });
      if (!checkedTarget.ok) {
        return checkedTarget;
      }
    }
    // The preview refuses a run the database's policies would refuse, with the same envelope.
    const permitted = checkRunPolicies({
      command: 'db migrate',
      app: appSpaceOf(aggregate),
      signatures: allSignatures,
      inForce,
      ref: namedRef,
      permitPolicyChange: options.permitPolicyChange ?? false,
      overrideChangePolicy: false,
      targetHash,
      invocation: options.invocation,
    });
    if (!permitted.ok) {
      return notOk(permitted.failure);
    }
    writesPolicies = permitted.value.toWrite !== undefined;
    const forbidden = refuseForbiddenMigrations({
      appSpaceId: aggregate.app.spaceId,
      checked: permitted.value,
      ref: namedRef,
      outcomes: checked.value,
      invocation: options.invocation,
    });
    if (forbidden !== undefined) {
      return notOk(forbidden);
    }
    outcomes = checked.value;
  } catch (error) {
    return notOk(
      errorFromCaught(
        error,
        (message) => `Failed to read the database's contract signature: ${message}`,
        {
          connection: typeof dbConnection === 'string' ? dbConnection : undefined,
        },
      ),
    );
  } finally {
    await closeQuietly(client);
  }

  if (outcomes === undefined || databaseSignatures === undefined) {
    throw new InvariantError('The dry run planned every space from the database it read');
  }
  const signatures = databaseSignatures;
  const planned = outcomes;
  const requestedTarget: MigrateTarget | undefined = targetsEmittedContract
    ? undefined
    : namedRef === undefined
      ? { kind: 'hash', hash: targetHash }
      : { kind: 'ref', ref: namedRef };
  const orderedMigrations: MigrateShowMigration[] = [];
  const orderedPlans: { readonly spaceId: string; readonly entry: PerSpacePlan }[] = [];
  for (const space of spacesInApplyOrder(aggregate)) {
    const outcome = planned.get(space.spaceId);
    if (outcome === undefined) {
      throw new InvariantError(`Unreachable: no planned outcome for space "${space.spaceId}"`);
    }

    if (outcome.kind === 'at-head') {
      // Empty-graph space already at target — nothing to run for this space.
      continue;
    }
    if (outcome.kind === 'never-planned') {
      return notOk(
        neverPlannedSpaceFailure(
          { ...outcome, position: databasePositionOf(outcome.liveSignature?.storageHash) },
          {
            appSpaceId: aggregate.app.spaceId,
            appSpace: appSpaceOf(aggregate),
            migrationsDir,
            target: requestedTarget,
            invocation: options.invocation,
            change: changeInForce,
          },
        ),
      );
    }
    if (outcome.kind === 'unreachable' || outcome.kind === 'signature-outside-graph') {
      return notOk(
        unreachableSpaceFailure(
          {
            spaceId: outcome.spaceId,
            fromHash:
              outcome.kind === 'signature-outside-graph'
                ? outcome.signatureHash
                : contractHashAtSignature(outcome.liveSignature),
            targetHash: outcome.targetHash,
            position: databasePositionOf(
              outcome.kind === 'signature-outside-graph'
                ? outcome.signatureHash
                : outcome.liveSignature?.storageHash,
            ),
          },
          {
            appSpaceId: aggregate.app.spaceId,
            appSpace: appSpaceOf(aggregate),
            target: requestedTarget,
            invocation: options.invocation,
            change: changeInForce,
          },
        ),
      );
    }
    if (outcome.kind === 'unsatisfiable') {
      return notOk(
        unsatisfiableSpaceFailure(outcome, {
          appSpace: appSpaceOf(aggregate),
          invocation: options.invocation,
        }),
      );
    }

    orderedPlans.push({ spaceId: space.spaceId, entry: outcome.plan });
    for (const edge of outcome.plan.migrationEdges) {
      orderedMigrations.push({
        spaceId: space.spaceId,
        dirName: edge.dirName,
        migrationHash: edge.migrationHash,
        from: edge.from,
        to: edge.to,
      });
    }
  }

  const schedule = runnerScheduleOf(
    aggregate,
    new Map(orderedPlans.map(({ spaceId, entry }) => [spaceId, entry])),
  );
  if (schedule.hasPendingWork) {
    const applicable = await refuseMigrationsThatCannotApply({
      storing: storing.value,
      resolutions: collectOrdered(schedule.applyOrder, schedule.perSpacePlans),
      migrationsDir,
      verifySnapshotContent,
      onUnrecordedSnapshot: undefined,
      invocation: options.invocation,
    });
    if (!applicable.ok) return applicable;
  }

  const count = orderedMigrations.length;
  const summary =
    count === 0
      ? 'Already up to date — nothing to run'
      : `${count} migration${count === 1 ? '' : 's'} will run`;

  const databaseSignatureHashBySpace = new Map(
    [aggregate.app, ...aggregate.extensions].map((space) => [
      space.spaceId,
      contractHashAtSignature(signatures.get(space.spaceId)),
    ]),
  );

  const signaturesToRemove =
    count > 0 || writesPolicies
      ? (await signaturesOutsideAggregate({ aggregate, signatures, migrationsDir })).leftover
      : [];

  const appPlan = orderedPlans.find(({ spaceId }) => spaceId === aggregate.app.spaceId)?.entry;
  const pathDecision = appPlan === undefined ? undefined : migratePathDecisionOf(appPlan);
  return ok({
    aggregate,
    contractHash,
    migrations: orderedMigrations,
    perSpace: buildPerSpaceBreakdown(orderedPlans, aggregate.app.spaceId, {
      includeSignatures: false,
    }),
    ...ifDefined('pathDecision', pathDecision),
    targetHash,
    ...ifDefined('targetRefName', namedRef?.name),
    ...ifDefined('databaseContract', signatures.get(aggregate.app.spaceId)?.storageHash),
    databaseInvariants: signatures.get(aggregate.app.spaceId)?.invariants ?? [],
    summary,
    databaseSignatureHashBySpace,
    ...(signaturesToRemove.length > 0 ? { signaturesToRemove } : {}),
  });
}
