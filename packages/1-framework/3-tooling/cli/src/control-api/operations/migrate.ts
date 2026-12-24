/**
 * Backs the `migrate` command. Resolves the recorded path for every space, replay-only (no introspect/diff/planner).
 */

import type { Contract, LedgerEntryRecord } from '@internal/contract/types';
import type { TargetBoundComponentDescriptor } from '@internal/framework-components/components';
import type {
  ChangeStrategy,
  ContractSerializer,
  ControlDriverInstance,
  ControlExtensionDescriptor,
  ControlFamilyInstance,
  DatabasePolicies,
  LeftoverSignature,
  MigrationAccessChange,
  MigrationOperationPolicy,
  MigrationOperationSubject,
  MigrationPlanOperation,
  TargetMigrationsCapability,
} from '@internal/framework-components/control';
import type { AggregateMigrationEdgeRef } from '@internal/migration-tools/aggregate';
import type {
  AggregateContractSpace,
  ContractSpaceAggregate,
} from '@internal/migration-tools/aggregate-loading';
import {
  allStorageElementsWithoutDdl,
  buildFabricatedMigrationEdge,
  type PerSpacePlan,
  type ResolveRecordedPathOutcome,
  requireHeadRef,
  resolveRecordedPath,
  spacesInApplyOrder,
} from '@internal/migration-tools/aggregate-planning';
import {
  type ContractSignatureRecordLike,
  contractHashAtSignature,
  lackedInvariants,
  signaturesOutsideAggregate,
} from '@internal/migration-tools/aggregate-verification';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import type { SnapshotContentVerifier } from '@internal/migration-tools/contract-snapshot-store';
import type { MigrationToolsError } from '@internal/migration-tools/errors';
import {
  isGraphNode,
  type UnsatisfiedInvariants,
  unsatisfiedInvariants,
} from '@internal/migration-tools/migration-graph';
import type { NamedRef } from '@internal/migration-tools/refs';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import { notOk, ok, type Result } from '@internal/utils/result';
import type { FutureCase } from '@internal/utils/types';
import { join } from 'pathe';
import { appliedSummary } from '../../utils/applied-summary';
import { withEditsAsWritten } from '../../utils/calls-as-written';
import {
  type CliStructuredError,
  errorMigrationHasUnfilledPlaceholders,
  errorPathUnreachable,
  type PathUnreachable,
  type PathUnreachableMeta,
  PLAN_ON_TOP_WHY,
  type PlanOnTopReason,
  planAgainThenApply,
  planThenApply,
} from '../../utils/cli-errors';
import {
  errorExtensionNeverPlanned,
  errorExtensionNoInvariantPath,
  errorExtensionPathUnreachable,
} from '../../utils/extension-path-failure';
import { migrateRunnerFailureError } from '../../utils/migrate-failure';
import type { DataProtectionRefusedOperation } from '../../utils/policy-errors';
import { declaredSettingsText, errorPermitPolicyChangeNeedsRef } from '../../utils/policy-errors';
import {
  type CliInvocation,
  cliCommand,
  dbMigrateRerun,
  dbMigrateTo,
} from '../../utils/printed-command';
import type { FailedMigrationOnDisk } from '../../utils/runner-failure-advice';
import { errorSignatureOutsideGraph, readLedgerQuietly } from '../../utils/signature-not-in-graph';
import { subjectText } from '../statements/plan-questions';
import type {
  ContractStoringOption,
  MigratePathDecision,
  MigrateResult,
  MigrateSuccess,
  MigrateTarget,
  OnControlProgress,
  PerSpaceExecutionEntry,
  SignatureNotRemovedReport,
  UnrecordedSnapshot,
  UnrecordedSnapshotListener,
} from '../types';
import {
  type BuildAggregateInputs,
  buildContractSpaceAggregate,
} from './contract-space-aggregate-loader';
import { type ContractStoring, checkContractsToStore, contractStoringOf } from './contract-storing';
import {
  type CheckedDatabasePolicies,
  checkRunPolicies,
  type DatabasePoliciesToWrite,
  databasePoliciesInForce,
  declaredChangeOf,
  forbiddingSettingsOfRun,
  refuseForbiddenChanges,
} from './database-policies';
import { hasPassed, haveSeparateMigrations } from './graph-queries';
import { errorAppSpaceNoInvariantPath } from './no-invariant-path';
import {
  appSpaceOf,
  type DatabasePosition,
  databasePositionOf,
  type MigrationPlanArguments,
  migrationPlanArguments,
  migrationPlanReplacing,
  type PlanEnd,
  type PlanSpace,
} from './plan-arguments';
import {
  buildPerSpaceBreakdown,
  collectOrdered,
  type OrderedResolution,
  runMigration,
  runnerFailureFacts,
} from './run-migration';
import { migrationWithUnfilledPlaceholders } from './unfilled-placeholders';

/**
 * Inputs for the aggregate-walking `migrate` control-api
 * operation.
 *
 * The CLI command resolves the descriptor surface (config, refs,
 * contract envelope) and hands a flat input through. The operation
 * is the single descriptor-free seam between the CLI and the
 * aggregate runtime.
 */
export interface ExecuteMigrateOptions<TFamilyId extends string, TTargetId extends string>
  extends UnrecordedSnapshotListener,
    ContractStoringOption {
  readonly driver: ControlDriverInstance<TFamilyId, TTargetId>;
  readonly familyInstance: ControlFamilyInstance<TFamilyId, unknown>;
  /** Already-validated app contract (the canonical "where we are heading" hash). */
  readonly contract: Contract;
  readonly migrations: TargetMigrationsCapability<
    TFamilyId,
    TTargetId,
    ControlFamilyInstance<TFamilyId, unknown>
  >;
  readonly frameworkComponents: ReadonlyArray<TargetBoundComponentDescriptor<TFamilyId, TTargetId>>;
  /** The target's contract serializer, which prints a contract built in memory as the document the run stores. */
  readonly contractSerializer: ContractSerializer<Contract>;
  readonly migrationsDir: string;
  readonly extensions: ReadonlyArray<ControlExtensionDescriptor<TFamilyId, TTargetId>>;
  readonly targetId: TTargetId;
  /** Content check for contract snapshots the aggregate loader resolves. */
  readonly verifySnapshotContent?: SnapshotContentVerifier;
  /** See {@link MigrateOptions.target}. */
  readonly target?: MigrateTarget;
  /** See {@link MigrateOptions.emittedContractHash}. */
  readonly emittedContractHash?: string;
  /** See {@link MigrateOptions.permitPolicyChange}. */
  readonly permitPolicyChange?: boolean;
  /** This command brought the Prisma contract space up to date before it planned, so a failed apply says so. */
  readonly prismaContractSpaceApplied?: boolean;
  /** The command line the advice of a failure repeats. */
  readonly invocation: CliInvocation;
  readonly onProgress?: OnControlProgress;
}

/**
 * Apply pending migrations across every contract space (app +
 * extensions). Replay-only: graph-walk against the on-disk graph for
 * every contract space; no synth, no introspection.
 *
 * Pipeline:
 *
 * 1. Load aggregate from disk (loader hydrates extension graphs;
 *    caller provides app-space packages).
 * 2. Read live signature rows per space (`familyInstance.readAllSignatures`).
 * 3. Per space: `resolveRecordedPath` plots the path from the live
 *    signature to `space.headRef.hash` (or `refHash` for the app
 *    space when provided). An empty-graph space whose elements are ALL
 *    externally managed resolves declaratively (signature to head, zero
 *    ops), mirroring the db-init aggregate planner: such a space ships
 *    no DDL and has nothing to author. Every other empty-graph space
 *    fails loudly — "never planned" is a user-error condition for
 *    replay.
 * 4. Hand off to {@link runMigration} (the runner-driving tail
 *    shared with `db init` / `db update`). The runner advances each
 *    space's signature as the last step of applying it.
 *
 * Encodes the replay-only contract: the app contract space must have an
 * authored migration graph on disk before this operation can advance it.
 */
export async function executeMigrate<TFamilyId extends string, TTargetId extends string>(
  options: ExecuteMigrateOptions<TFamilyId, TTargetId>,
): Promise<MigrateResult> {
  const {
    driver,
    familyInstance,
    contract,
    migrations,
    frameworkComponents,
    migrationsDir,
    extensions,
    targetId,
    target,
    onProgress,
  } = options;
  const storing = contractStoringOf(options.ledgerContracts, familyInstance, targetId);
  if (!storing.ok) return storing;
  const contractStoring = storing.value;
  const ref = target?.kind === 'ref' ? target.ref : undefined;
  if (options.permitPolicyChange === true && ref === undefined) {
    return notOk(
      errorPermitPolicyChangeNeedsRef({
        refOption: 'target',
        to: target?.kind === 'hash' ? target.hash : undefined,
      }),
    );
  }

  const loadInputs: BuildAggregateInputs<TFamilyId, TTargetId> = {
    targetId,
    migrationsDir,
    appContract: contract,
    extensions,
    deserializeContract: (json) => familyInstance.deserializeContract(json),
    ...ifDefined('verifySnapshotContent', options.verifySnapshotContent),
  };
  const loaded = await buildContractSpaceAggregate(loadInputs);
  if (!loaded.ok) {
    throw loaded.failure;
  }
  const aggregate = loaded.value;

  const signatureRows = await familyInstance.readAllSignatures({ driver });
  const { leftover: leftoverSignatures } = await signaturesOutsideAggregate({
    aggregate,
    signatures: signatureRows,
    migrationsDir,
  });
  const appTargetHash =
    target === undefined
      ? requireHeadRef(aggregate.app).hash
      : target.kind === 'ref'
        ? target.ref.hash
        : target.hash;
  const databaseConfig = await familyInstance.readDatabaseConfig({ driver });
  const inForce = databasePoliciesInForce(databaseConfig, familyInstance.databaseConfigLocation);

  // Plan every space via graph-walk. App space targets `ref` when
  // provided, otherwise its own head; extensions always walk to their
  // own head ref. Planning writes nothing; the policies are checked
  // before anything runs.
  const planned = await planEverySpace({
    aggregate,
    signatures: signatureRows,
    appTarget: {
      hash: appTargetHash,
      invariants: ref?.invariants,
      refName: ref?.name,
    },
    storageNameOf: (operation) => familyInstance.storageNameOf(operation),
    accessChangesOf: (operations) => familyInstance.accessChangesOf(operations),
    migrationsDir,
    invocation: options.invocation,
    readLedger: (spaceId) => familyInstance.readLedger({ driver, space: spaceId }),
    change: inForce.change,
    declaredChange: declaredChangeOf(databaseConfig, ref),
  });
  if (!planned.ok) {
    return notOk(planned.failure);
  }
  // A signature outside the graph is reported before the policies: its advice already gives the
  // recovery the change policy permits.
  const checkedPolicies = checkRunPolicies({
    command: 'db migrate',
    app: appSpaceOf(aggregate),
    signatures: signatureRows,
    inForce,
    ref,
    permitPolicyChange: options.permitPolicyChange ?? false,
    overrideChangePolicy: false,
    targetHash: appTargetHash,
    invocation: options.invocation,
  });
  if (!checkedPolicies.ok) {
    return notOk(checkedPolicies.failure);
  }
  const forbidden = refuseForbiddenMigrations({
    appSpaceId: aggregate.app.spaceId,
    checked: checkedPolicies.value,
    ref,
    outcomes: planned.value,
    invocation: options.invocation,
  });
  if (forbidden !== undefined) {
    return notOk(forbidden);
  }
  const policiesToWrite = checkedPolicies.value.toWrite;
  const allSpaces: ReadonlyArray<AggregateContractSpace> = [aggregate.app, ...aggregate.extensions];
  const movingPlans = new Map<string, PerSpacePlan>();
  // An empty-graph space already at its target is kept from the runner, which would write a
  // signature for it; the success envelope still lists it.
  const plansAtHead = new Map<string, PerSpacePlan>();
  for (const space of allSpaces) {
    const outcome = planned.value.get(space.spaceId);
    if (outcome === undefined) {
      throw new InvariantError(`Unreachable: no planned outcome for space "${space.spaceId}"`);
    }

    if (outcome.kind === 'at-head') {
      plansAtHead.set(space.spaceId, outcome.plan);
      continue;
    }
    if (outcome.kind === 'never-planned') {
      return notOk(
        neverPlannedSpaceFailure(outcome, {
          appSpaceId: aggregate.app.spaceId,
          appSpace: appSpaceOf(aggregate),
          migrationsDir,
          target,
          invocation: options.invocation,
          change: inForce.change,
        }),
      );
    }
    if (outcome.kind === 'unreachable') {
      return notOk(
        unreachableSpaceFailure(
          {
            spaceId: outcome.spaceId,
            fromHash: contractHashAtSignature(outcome.liveSignature),
            targetHash: outcome.targetHash,
            position: databasePositionOf(outcome.liveSignature?.storageHash),
          },
          {
            appSpaceId: aggregate.app.spaceId,
            appSpace: appSpaceOf(aggregate),
            target,
            invocation: options.invocation,
            change: inForce.change,
          },
        ),
      );
    }
    if (outcome.kind === 'unsatisfiable') {
      return notOk(
        unsatisfiableSpaceFailure(outcome, {
          appSpace: appSpaceOf(
            aggregate,
            options.emittedContractHash === undefined
              ? undefined
              : { hash: options.emittedContractHash },
          ),
          invocation: options.invocation,
        }),
      );
    }

    movingPlans.set(space.spaceId, outcome.plan);
  }

  const schedule = runnerScheduleOf(aggregate, movingPlans);
  const { perSpacePlans, canonicalOrder, applyOrder, hasPendingWork } = schedule;
  const plansKeptFromRunner = new Map([...plansAtHead, ...schedule.keptFromRunner]);

  // Short-circuit when no space has work. `perSpace[]` still lists every
  // loaded space, including those kept from the runner.
  if (!hasPendingWork && policiesToWrite !== undefined) {
    return runPolicyOnly({
      ...options,
      aggregate,
      plans: new Map([...plansKeptFromRunner, ...perSpacePlans]),
      canonicalOrder,
      policiesToWrite,
      inForce,
      leftoverSignatures,
    });
  }
  if (!hasPendingWork) {
    const ordered = canonicalOrder
      .filter((spaceId) => perSpacePlans.has(spaceId) || plansKeptFromRunner.has(spaceId))
      .map((spaceId) => {
        const entry = perSpacePlans.get(spaceId) ?? plansKeptFromRunner.get(spaceId);
        if (entry === undefined) {
          throw new InvariantError(`Unreachable: missing per-space plan for "${spaceId}"`);
        }
        return { spaceId, entry };
      });
    const perSpace = buildPerSpaceBreakdown(ordered, aggregate.app.spaceId, {
      includeSignatures: true,
    });
    const totalSpaces = ordered.length;
    return ok(
      buildSuccess({
        aggregate,
        orderedResolutions: ordered,
        perSpace,
        totalOpsExecuted: 0,
        summary:
          totalSpaces === 0
            ? 'Already up to date — no contract spaces are loaded'
            : totalSpaces === 1
              ? 'Already up to date'
              : `Already up to date across ${totalSpaces} space(s)`,
      }),
    );
  }

  const applicable = await refuseMigrationsThatCannotApply({
    storing: contractStoring,
    resolutions: collectOrdered(applyOrder, perSpacePlans),
    migrationsDir,
    verifySnapshotContent: options.verifySnapshotContent,
    onUnrecordedSnapshot: options.onUnrecordedSnapshot,
    invocation: options.invocation,
  });
  if (!applicable.ok) return applicable;
  const applied = await runMigration({
    aggregate,
    perSpacePlans,
    applyOrder,
    driver,
    familyInstance,
    migrations,
    frameworkComponents,
    policy: MIGRATE_POLICY,
    ...ifDefined('databasePolicies', policiesToWrite?.policies),
    expectedDatabasePolicies: inForce,
    leftoverSignatures,
    action: 'migrate',
    contractStoring,
    contractSerializer: options.contractSerializer,
    ...ifDefined('onProgress', onProgress),
  });

  if (!applied.ok) {
    const facts = await withEditsAsWritten(
      runnerFailureFacts(
        applied.failure,
        collectOrdered(applyOrder, perSpacePlans),
        options.prismaContractSpaceApplied,
      ),
    );
    return notOk(
      migrateRunnerFailureError(
        applied.failure,
        facts,
        facts.failedMigration === undefined
          ? undefined
          : failedMigrationOnDisk(facts.failedMigration, migrationsDir, aggregate.app),
        options.invocation,
        inForce.change.includes('reconcile'),
      ),
    );
  }

  // Merge the plans kept from the runner back into the canonical order so
  // the success envelope lists every loaded space, not just those the runner
  // executed.
  const orderedAll = canonicalOrder
    .filter((spaceId) => perSpacePlans.has(spaceId) || plansKeptFromRunner.has(spaceId))
    .map((spaceId) => {
      if (perSpacePlans.has(spaceId)) {
        const fromRunner = applied.value.orderedResolutions.find((r) => r.spaceId === spaceId);
        if (fromRunner !== undefined) return fromRunner;
      }
      const entry = plansKeptFromRunner.get(spaceId);
      if (entry === undefined) {
        throw new InvariantError(`Unreachable: missing per-space plan for "${spaceId}"`);
      }
      return { spaceId, entry };
    });
  const perSpaceAll = buildPerSpaceBreakdown(orderedAll, aggregate.app.spaceId, {
    includeSignatures: true,
  });
  const totalMigrationsApplied = applied.value.orderedResolutions.reduce(
    (sum, r) => sum + r.entry.migrationEdges.length,
    0,
  );
  const applySummary = appliedSummary({
    migrations: totalMigrationsApplied,
    planned: applied.value.totalOpsPlanned,
    executed: applied.value.totalOpsExecuted,
    spaces: orderedAll.length,
  });
  const summary =
    policiesToWrite === undefined
      ? applySummary
      : `${applySummary}; policies updated: ${declaredSettingsText(policiesToWrite.differences)}`;

  return ok({
    ...buildSuccess({
      aggregate,
      orderedResolutions: orderedAll,
      perSpace: perSpaceAll,
      totalOpsExecuted: applied.value.totalOpsExecuted,
      summary,
    }),
    ...ifDefined('databasePoliciesUpdated', policiesToWrite?.differences),
    ...removedSignaturesOf(applied.value),
  });
}

function removedSignaturesOf({
  removedSignatures,
  signaturesNotRemoved,
}: {
  readonly removedSignatures: readonly LeftoverSignature[];
  readonly signaturesNotRemoved: readonly SignatureNotRemovedReport[];
}): Pick<MigrateSuccess, 'removedSignatures' | 'signaturesNotRemoved'> {
  return {
    ...(removedSignatures.length === 0 ? {} : { removedSignatures }),
    ...(signaturesNotRemoved.length === 0 ? {} : { signaturesNotRemoved }),
  };
}

/** The migration of `edges` that holds the operation at `operationIndex` of their joined operations. */
function migrationAt(
  edges: readonly AggregateMigrationEdgeRef[],
  operationIndex: number,
): string | undefined {
  let start = 0;
  for (const edge of edges) {
    if (operationIndex < start + edge.operationCount) return edge.dirName;
    start += edge.operationCount;
  }
  return undefined;
}

function recordedOperations(
  spaceId: string,
  entry: PerSpacePlan,
  subjects: readonly MigrationOperationSubject[],
): readonly DataProtectionRefusedOperation[] {
  return subjects.map(({ operationIndex, subject }) => {
    const operation = entry.displayOps[operationIndex];
    if (operation === undefined) {
      throw new InvariantError(
        `Unreachable: space "${spaceId}" names operation ${operationIndex}, which its plan does not hold`,
      );
    }
    return {
      spaceId,
      ...ifDefined('dirName', migrationAt(entry.migrationEdges, operationIndex)),
      operationId: operation.id,
      subject: subjectText(subject, { origin: entry.destinationContract, statements: [] }),
      label: operation.label,
    };
  });
}

/** The plans `db migrate` hands to its runner, and those it keeps from it. */
export interface RunnerSchedule {
  readonly perSpacePlans: ReadonlyMap<string, PerSpacePlan>;
  /** A space with no signature whose plan moves nothing: the runner would write a signature for it. */
  readonly keptFromRunner: ReadonlyMap<string, PerSpacePlan>;
  /** Every loaded space, in the order the runner applies spaces. */
  readonly canonicalOrder: readonly string[];
  /** The spaces of {@link perSpacePlans}, in that order. */
  readonly applyOrder: readonly string[];
  /** Whether a plan for the runner runs operations or advances a signature, as a zero-op plan for an extension space Prisma emits no DDL for does. */
  readonly hasPendingWork: boolean;
}

/** Chooses, from the plans of the spaces not already at their target, what `db migrate` hands to its runner; its dry run checks the same plans. */
export function runnerScheduleOf(
  aggregate: ContractSpaceAggregate,
  plans: ReadonlyMap<string, PerSpacePlan>,
): RunnerSchedule {
  const perSpacePlans = new Map<string, PerSpacePlan>();
  const keptFromRunner = new Map<string, PerSpacePlan>();
  for (const [spaceId, plan] of plans) {
    (leavesUnmarkedSpaceUntouched(plan) ? keptFromRunner : perSpacePlans).set(spaceId, plan);
  }
  const canonicalOrder = spacesInApplyOrder(aggregate).map((space) => space.spaceId);
  const applyOrder = canonicalOrder.filter((spaceId) => perSpacePlans.has(spaceId));
  const hasPendingWork = applyOrder.some((spaceId) => {
    const entry = perSpacePlans.get(spaceId);
    return entry !== undefined && planRequiresExecution(entry);
  });
  return { perSpacePlans, keptFromRunner, canonicalOrder, applyOrder, hasPendingWork };
}

/**
 * Refuses migrations the run would apply but cannot: one whose `migration.ts` still has placeholders, or, under `db.ledgerContracts: true`, one whose contract cannot be stored. `db migrate` and its dry run both call it once they know which migrations the run applies.
 */
export async function refuseMigrationsThatCannotApply(args: {
  readonly storing: ContractStoring;
  readonly resolutions: readonly OrderedResolution[];
  readonly migrationsDir: string;
  readonly verifySnapshotContent: SnapshotContentVerifier | undefined;
  readonly onUnrecordedSnapshot: ((unrecorded: UnrecordedSnapshot) => void) | undefined;
  readonly invocation: CliInvocation;
}): Promise<Result<void, CliStructuredError>> {
  const unfilled = await migrationWithUnfilledPlaceholders(
    new Map(args.resolutions.map(({ spaceId, entry }) => [spaceId, entry])),
    args.resolutions.map(({ spaceId }) => spaceId),
    args.migrationsDir,
  );
  if (unfilled !== undefined) {
    return notOk(errorMigrationHasUnfilledPlaceholders(unfilled, args.invocation));
  }
  return checkContractsToStore(args);
}

/**
 * Refuses a run whose pending migrations, in any space, lose data or change who can read or write
 * data where the run's data protection policy forbids it. `db migrate`, `db migrate --dry-run` and the
 * control API's `migrate` all decide it here.
 */
export function refuseForbiddenMigrations(args: {
  readonly appSpaceId: string;
  readonly checked: CheckedDatabasePolicies;
  readonly ref: NamedRef | undefined;
  readonly outcomes: ReadonlyMap<string, PlannedSpaceOutcome>;
  readonly invocation: CliInvocation;
}): CliStructuredError | undefined {
  const pending = [...args.outcomes].flatMap(([spaceId, outcome]) =>
    outcome.kind === 'ok' ? [{ spaceId, entry: outcome.plan }] : [],
  );
  return refuseForbiddenChanges({
    appSpaceId: args.appSpaceId,
    command: 'db migrate',
    invocation: args.invocation,
    forbidden: forbiddingSettingsOfRun(args.checked, args.ref),
    dataLoss: pending.flatMap(({ spaceId, entry }) =>
      recordedOperations(spaceId, entry, entry.dataLoss),
    ),
    accessChanges: pending.flatMap(({ spaceId, entry }) =>
      recordedOperations(spaceId, entry, entry.accessChanges),
    ),
  });
}

const MIGRATE_POLICY = {
  allowedOperationClasses: ['additive', 'widening', 'destructive', 'data'],
} as const satisfies MigrationOperationPolicy;

/**
 * Nothing is pending, but the run has policies to record: the runner applies the application
 * space's plan, which runs no migration, so that its signature update records them.
 */
async function runPolicyOnly<TFamilyId extends string, TTargetId extends string>(
  args: ExecuteMigrateOptions<TFamilyId, TTargetId> & {
    readonly aggregate: ContractSpaceAggregate;
    /** Every loaded space's plan, none of which has work; the application space's runs to record the policies. */
    readonly plans: ReadonlyMap<string, PerSpacePlan>;
    readonly canonicalOrder: readonly string[];
    readonly policiesToWrite: DatabasePoliciesToWrite;
    readonly inForce: DatabasePolicies;
    readonly leftoverSignatures: readonly LeftoverSignature[];
  },
): Promise<MigrateResult> {
  const { aggregate, plans, policiesToWrite } = args;
  const appSpaceId = aggregate.app.spaceId;
  const appPlan = plans.get(appSpaceId);
  if (appPlan === undefined) {
    throw new InvariantError(`Unreachable: no plan for the application space "${appSpaceId}"`);
  }
  const perSpacePlans = new Map([[appSpaceId, appPlan]]);
  const applied = await runMigration({
    aggregate,
    perSpacePlans,
    applyOrder: [appSpaceId],
    driver: args.driver,
    familyInstance: args.familyInstance,
    migrations: args.migrations,
    frameworkComponents: args.frameworkComponents,
    policy: MIGRATE_POLICY,
    databasePolicies: policiesToWrite.policies,
    expectedDatabasePolicies: args.inForce,
    leftoverSignatures: args.leftoverSignatures,
    action: 'migrate',
    contractStoring: 'none',
    contractSerializer: args.contractSerializer,
    ...ifDefined('onProgress', args.onProgress),
  });
  if (!applied.ok) {
    const facts = runnerFailureFacts(
      applied.failure,
      collectOrdered([appSpaceId], perSpacePlans),
      args.prismaContractSpaceApplied,
    );
    return notOk(
      migrateRunnerFailureError(
        applied.failure,
        facts,
        undefined,
        args.invocation,
        args.inForce.change.includes('reconcile'),
      ),
    );
  }
  const orderedAll = args.canonicalOrder.flatMap((spaceId) => {
    const entry = plans.get(spaceId);
    if (entry === undefined) return [];
    const fromRunner = applied.value.orderedResolutions.find((r) => r.spaceId === spaceId);
    return [fromRunner ?? { spaceId, entry }];
  });
  return ok({
    ...buildSuccess({
      aggregate,
      orderedResolutions: orderedAll,
      perSpace: buildPerSpaceBreakdown(orderedAll, appSpaceId, { includeSignatures: true }),
      totalOpsExecuted: 0,
      summary: `Policies updated: ${declaredSettingsText(policiesToWrite.differences)}`,
    }),
    databasePoliciesUpdated: policiesToWrite.differences,
    ...removedSignaturesOf(applied.value),
  });
}

/**
 * Outcome variants for one space's path computation.
 *
 * Callers switch on `kind` and map to their own error representation:
 * `executeMigrate` throws / returns `notOk`; `executeMigrateShowCommand`
 * returns a CLI structured error. The shared discriminant guarantees both
 * paths feed `resolveRecordedPath` the same inputs.
 *
 * @internal Exported for `executeMigrateShowCommand` to call.
 */
export type SpacePathOutcome =
  | { readonly kind: 'ok'; readonly plan: PerSpacePlan }
  | { readonly kind: 'at-head'; readonly plan: PerSpacePlan }
  | {
      readonly kind: 'never-planned';
      readonly spaceId: string;
      readonly liveSignature: ContractSignatureRecordLike | null;
      readonly targetHash: string;
    }
  | ContractSignatureOutsideGraphOutcome
  | {
      readonly kind: 'unreachable';
      readonly spaceId: string;
      readonly liveSignature: ContractSignatureRecordLike | null;
      readonly targetHash: string;
    }
  | {
      readonly kind: 'unsatisfiable';
      readonly spaceId: string;
      readonly isAppSpace: boolean;
      readonly targetHash: string;
      /** The invariants the target requires that the database does not record. */
      readonly required: readonly string[];
      /** The pathfinder's account of why no route provides them. */
      readonly unsatisfied: UnsatisfiedInvariants;
      readonly targetSpace: AggregateContractSpace;
      readonly liveHash: string;
      readonly refName: string | undefined;
    };

/**
 * Compute the graph-walk path for one contract space.
 *
 * Encapsulates the invariant-correct input assembly that both
 * `executeMigrate` and `executeMigrateShowCommand` must use:
 * - `currentSignature` carries the full live signature including `invariants`
 *   (not a stripped `{ storageHash, invariants: [] }` shell).
 * - `targetInvariants` uses the caller-supplied `refInvariants` when a
 *   `--to` ref was resolved (not always the file head ref's invariants).
 *
 * Both callers map the returned `SpacePathOutcome` to their own error
 * representation; the path-compute logic is shared and identical.
 *
 * @internal Exported for `executeMigrateShowCommand`.
 */
export function planSpacePath({
  space,
  aggregate,
  targetHash,
  refInvariants,
  liveSignature,
  refName,
  storageNameOf,
  accessChangesOf,
}: {
  readonly space: AggregateContractSpace;
  readonly aggregate: Pick<ContractSpaceAggregate, 'targetId' | 'app'>;
  readonly targetHash: string;
  readonly refInvariants: readonly string[] | undefined;
  readonly liveSignature: ContractSignatureRecordLike | null;
  readonly refName?: string;
  readonly storageNameOf: (operation: MigrationPlanOperation) => string;
  readonly accessChangesOf: (
    operations: readonly MigrationPlanOperation[],
  ) => readonly MigrationAccessChange[];
}): SpacePathOutcome {
  const isAppSpace = space.spaceId === aggregate.app.spaceId;
  const headRef = requireHeadRef(space);
  const graph = space.graph();
  const extensionShipsNoMigrations = !isAppSpace && graph.nodes.size === 0;

  if (
    liveSignature !== null &&
    !extensionShipsNoMigrations &&
    !isGraphNode(liveSignature.storageHash, graph)
  ) {
    return {
      kind: 'signature-outside-graph',
      spaceId: space.spaceId,
      signatureHash: liveSignature.storageHash,
      targetHash,
    };
  }

  if (graph.nodes.size === 0) {
    const liveHash = liveSignature?.storageHash;
    if (targetHash === liveHash || (liveHash === undefined && targetHash === EMPTY_CONTRACT_HASH)) {
      return {
        kind: 'at-head',
        plan: buildAtHeadResolution({
          aggregateTargetId: aggregate.targetId,
          space,
          targetHash,
          liveSignature,
        }),
      };
    }
    // Empty-graph extension space not yet at head: the space ships no
    // migration packages at all. Advancing the signature without migrations
    // (the db-init aggregate planner's declared-state strategy, mirrored
    // here) is valid only when Prisma emits no DDL for any element the
    // space declares (e.g. Supabase's auth/storage), so its declared state needs
    // no migration to be true, and there is no command that could author an
    // edge for it. A space that declares an element Prisma emits DDL for, but
    // ships no migration graph, is an authoring bug: it falls through to the
    // never-planned failure, like an app space with no authored graph.
    if (!isAppSpace && allStorageElementsWithoutDdl(space.contract())) {
      if (headRef.invariants.length > 0) {
        const required = lackedInvariants(headRef.invariants, liveSignature);
        return {
          kind: 'unsatisfiable',
          spaceId: space.spaceId,
          isAppSpace,
          targetHash,
          required,
          unsatisfied: unsatisfiedInvariants(
            graph,
            liveHash ?? EMPTY_CONTRACT_HASH,
            targetHash,
            new Set(required),
          ),
          targetSpace: space,
          liveHash: liveHash ?? EMPTY_CONTRACT_HASH,
          refName: undefined,
        };
      }
      return {
        kind: 'ok',
        plan: buildAtHeadResolution({
          aggregateTargetId: aggregate.targetId,
          space,
          targetHash,
          liveSignature,
        }),
      };
    }
    return { kind: 'never-planned', spaceId: space.spaceId, liveSignature, targetHash };
  }

  const targetInvariants =
    isAppSpace && refInvariants !== undefined ? refInvariants : headRef.invariants;
  const targetSpace: AggregateContractSpace =
    targetHash === headRef.hash && targetInvariants === headRef.invariants
      ? space
      : { ...space, headRef: { hash: targetHash, invariants: targetInvariants } };

  const walked = resolveRecordedPath({
    aggregateTargetId: aggregate.targetId,
    space: targetSpace,
    currentSignature: liveSignature,
    ...(isAppSpace && refName !== undefined ? { refName } : {}),
    storageNameOf,
    accessChangesOf,
  });

  return spacePathOfRecordedPath(walked, {
    spaceId: space.spaceId,
    isAppSpace,
    liveSignature,
    targetHash,
    targetInvariants,
    targetSpace,
    refName,
  });
}

/**
 * `MIGRATION.NO_INVARIANT_PATH` for a space no route of whose migrations provides the invariants
 * its target requires. The run and its dry run report the same error: the app space's advice adds a
 * migration and runs the user's `db migrate` again; an extension's migrations come with the
 * extension.
 */
export function unsatisfiableSpaceFailure(
  outcome: Extract<SpacePathOutcome, { readonly kind: 'unsatisfiable' }>,
  run: { readonly appSpace: PlanSpace; readonly invocation: CliInvocation },
): MigrationToolsError {
  const input = {
    spaceId: outcome.spaceId,
    fromHash: outcome.liveHash,
    targetHash: outcome.targetHash,
    required: outcome.required,
    unsatisfied: outcome.unsatisfied,
  };
  if (!outcome.isAppSpace) {
    return errorExtensionNoInvariantPath({
      ...input,
      command: 'db migrate',
      invocation: run.invocation,
    });
  }
  return errorAppSpaceNoInvariantPath({
    ...input,
    graph: outcome.targetSpace.graph(),
    refName: outcome.refName,
    emittedHash: run.appSpace.emittedHash,
    apply:
      run.invocation.rerunArgs === undefined && outcome.refName !== undefined
        ? dbMigrateTo(run.invocation, outcome.refName)
        : dbMigrateRerun(run.invocation),
    invocation: run.invocation,
  });
}

/** A space's path from the outcome of resolving its recorded path. */
export function spacePathOfRecordedPath(
  walked: ResolveRecordedPathOutcome,
  space: {
    readonly spaceId: string;
    readonly isAppSpace: boolean;
    readonly liveSignature: ContractSignatureRecordLike | null;
    readonly targetHash: string;
    readonly targetInvariants: readonly string[];
    readonly targetSpace: AggregateContractSpace;
    readonly refName: string | undefined;
  },
): SpacePathOutcome {
  const { spaceId, isAppSpace, liveSignature, targetHash, targetInvariants, targetSpace, refName } =
    space;
  if (walked.kind === 'unreachable') {
    return { kind: 'unreachable', spaceId, liveSignature, targetHash };
  }
  if (walked.kind === 'unsatisfiable') {
    return {
      kind: 'unsatisfiable',
      spaceId,
      isAppSpace,
      targetHash,
      required: lackedInvariants(targetInvariants, liveSignature),
      unsatisfied: walked,
      targetSpace,
      liveHash: liveSignature?.storageHash ?? EMPTY_CONTRACT_HASH,
      refName,
    };
  }
  if (walked.kind !== 'ok') {
    const later: FutureCase = walked.kind;
    throw new InvariantError(`Resolving a recorded path gave an outcome of kind "${later}".`);
  }
  return { kind: 'ok', plan: walked.result };
}

/**
 * A space whose signature names a contract that is not a node of its migration graph, even when that
 * contract is the target: no migration records how the database got there. An extension space
 * that ships no migrations is never one: its signature advances to the extension's head without DDL.
 */
export interface ContractSignatureOutsideGraphOutcome {
  readonly kind: 'signature-outside-graph';
  readonly spaceId: string;
  readonly signatureHash: string;
  readonly targetHash: string;
}

/** Every outcome a run can continue past; a signature outside its graph refuses the run. */
export type PlannedSpaceOutcome = Exclude<SpacePathOutcome, ContractSignatureOutsideGraphOutcome>;

interface PlanSpacesInputs {
  readonly aggregate: Pick<ContractSpaceAggregate, 'targetId' | 'app' | 'extensions'>;
  readonly signatures: ReadonlyMap<string, ContractSignatureRecordLike | null>;
  readonly appTarget: {
    readonly hash: string;
    readonly invariants: readonly string[] | undefined;
    readonly refName: string | undefined;
  };
  readonly storageNameOf: (operation: MigrationPlanOperation) => string;
  readonly accessChangesOf: (
    operations: readonly MigrationPlanOperation[],
  ) => readonly MigrationAccessChange[];
}

/** Every contract space's outcome, keyed by space, the application space first. */
function planSpaces(args: PlanSpacesInputs): ReadonlyMap<string, SpacePathOutcome> {
  const { aggregate, appTarget } = args;
  return new Map(
    [aggregate.app, ...aggregate.extensions].map((space) => {
      const isAppSpace = space.spaceId === aggregate.app.spaceId;
      const outcome = planSpacePath({
        space,
        aggregate,
        targetHash: isAppSpace ? appTarget.hash : requireHeadRef(space).hash,
        refInvariants: isAppSpace ? appTarget.invariants : undefined,
        liveSignature: args.signatures.get(space.spaceId) ?? null,
        ...(isAppSpace ? ifDefined('refName', appTarget.refName) : {}),
        storageNameOf: args.storageNameOf,
        accessChangesOf: args.accessChangesOf,
      });
      return [space.spaceId, outcome] as const;
    }),
  );
}

/**
 * Plans every contract space from the database's signatures and refuses with
 * `MIGRATION.SIGNATURE_NOT_IN_GRAPH` for the first space, the application space first, whose signature is
 * outside its graph, before any other failure a space reports. `db migrate`, `db migrate --dry-run`
 * and the control API's `migrate` all decide it here, so they refuse the same database with the
 * same envelope.
 */
export async function planEverySpace(
  args: PlanSpacesInputs & {
    readonly migrationsDir: string;
    readonly invocation: CliInvocation;
    readonly readLedger: (spaceId: string) => Promise<readonly LedgerEntryRecord[]>;
    /** The database's change policy in force, which decides the recoveries a mismatch gives. */
    readonly change: readonly ChangeStrategy[];
    /** The change policy somebody declared, as `declaredChangeOf` finds it. */
    readonly declaredChange: readonly ChangeStrategy[] | undefined;
  },
): Promise<Result<ReadonlyMap<string, PlannedSpaceOutcome>, CliStructuredError>> {
  const { aggregate } = args;
  const planned = planSpaces(args);
  const continuing = new Map<string, PlannedSpaceOutcome>();
  for (const space of [aggregate.app, ...aggregate.extensions]) {
    const outcome = planned.get(space.spaceId);
    if (outcome === undefined) {
      throw new InvariantError(`Unreachable: no planned outcome for space "${space.spaceId}"`);
    }
    if (outcome.kind !== 'signature-outside-graph') {
      continuing.set(space.spaceId, outcome);
      continue;
    }
    return notOk(
      errorSignatureOutsideGraph({
        spaceId: space.spaceId,
        owner:
          space.spaceId === aggregate.app.spaceId
            ? { kind: 'application', emittedContractHash: requireHeadRef(space).hash }
            : { kind: 'extension' },
        signatureHash: outcome.signatureHash,
        targetHash: outcome.targetHash,
        graph: space.graph(),
        migrationsDir: args.migrationsDir,
        ledger: await readLedgerQuietly(() => args.readLedger(space.spaceId)),
        invocation: args.invocation,
        change: args.change,
        declaredChange: args.declaredChange,
        targetRefName: args.appTarget.refName,
      }),
    );
  }
  return ok(continuing);
}

/**
 * Build a zero-op {@link PerSpacePlan} for an empty-graph space —
 * either one whose live signature already matches the target (at-head), or
 * an extension space Prisma emits no DDL for, whose signature must advance to the head
 * ref with no DDL (declared-state). Lets the apply pipeline thread the
 * space through `perSpacePlans` -> `applyOrder` -> the success
 * envelope's `perSpace[]` block so the result reflects every loaded
 * space, even when there is nothing to execute.
 */
function buildAtHeadResolution(args: {
  readonly aggregateTargetId: string;
  readonly space: AggregateContractSpace;
  readonly targetHash: string;
  readonly liveSignature: ContractSignatureRecordLike | null;
}): PerSpacePlan {
  const { aggregateTargetId, space, targetHash, liveSignature } = args;
  return {
    plan: {
      targetId: aggregateTargetId,
      spaceId: space.spaceId,
      origin: liveSignature === null ? null : { storageHash: liveSignature.storageHash },
      destination: { storageHash: targetHash },
      operations: [],
      providedInvariants: [],
    },
    displayOps: [],
    destinationContract: space.contract(),
    strategy: 'declared-state',
    appliedStatements: [],
    dataLoss: [],
    accessChanges: [],
    temporaryValues: [],
    migrationEdges: [
      buildFabricatedMigrationEdge({
        currentSignatureStorageHash: liveSignature?.storageHash,
        destinationContractJson: space.contract(),
        destinationStorageHash: targetHash,
        operationCount: 0,
      }),
    ],
  };
}

/** Handing this plan to the runner would write a signature the database never had. */
function leavesUnmarkedSpaceUntouched(entry: PerSpacePlan): boolean {
  return !entry.plan.origin && !planRequiresExecution(entry);
}

/**
 * A plan needs the runner when it executes operations or advances the
 * space's signature (a declared-state resolution has zero operations but a
 * destination hash the live signature doesn't carry yet).
 */
function planRequiresExecution(entry: PerSpacePlan): boolean {
  if (entry.plan.operations.length > 0) return true;
  return contractHashAtSignature(entry.plan.origin) !== entry.plan.destination.storageHash;
}

interface BuildSuccessArgs {
  readonly aggregate: ContractSpaceAggregate;
  readonly orderedResolutions: ReadonlyArray<{
    readonly spaceId: string;
    readonly entry: PerSpacePlan;
  }>;
  readonly perSpace: ReadonlyArray<PerSpaceExecutionEntry>;
  readonly totalOpsExecuted: number;
  readonly summary: string;
}

/** How the application space's path was chosen, as `db migrate` reports it; `--dry-run` reports the same. */
export function migratePathDecisionOf(plan: PerSpacePlan): MigratePathDecision | undefined {
  const decision = plan.pathDecision;
  if (decision === undefined) return undefined;
  return {
    fromHash: decision.fromHash,
    toHash: decision.toHash,
    alternativeCount: decision.alternativeCount,
    tieBreakReasons: decision.tieBreakReasons,
    ...(decision.refName !== undefined ? { refName: decision.refName } : {}),
    requiredInvariants: decision.requiredInvariants ?? [],
    satisfiedInvariants: decision.satisfiedInvariants ?? [],
    selectedPath: decision.selectedPath.map((entry) => ({
      dirName: entry.dirName,
      migrationHash: entry.migrationHash,
      from: entry.from,
      to: entry.to,
      invariants: entry.invariants,
    })),
  };
}

function buildSuccess(args: BuildSuccessArgs): MigrateSuccess {
  const appResolution = args.orderedResolutions.find(
    (r) => r.spaceId === args.aggregate.app.spaceId,
  );
  const appSignatureHash =
    appResolution?.entry.plan.destination.storageHash ?? requireHeadRef(args.aggregate.app).hash;

  // One entry per migration directory that ran. A space with no migration directory, such as an
  // one Prisma emits no DDL for, moves its signature through a fabricated edge with no `dirName`; that is not
  // a migration, and `perSpace[]` reports it.
  const applied = args.orderedResolutions.flatMap((r) => {
    const edges = r.entry.migrationEdges.filter((edge) => edge.dirName !== '');
    return edges.map((edge) => ({
      spaceId: r.spaceId,
      dirName: edge.dirName,
      migrationHash: edge.migrationHash,
      from: edge.from,
      to: edge.to,
      operationsExecuted: edge.operationCount,
    }));
  });

  const pathDecision =
    appResolution === undefined ? undefined : migratePathDecisionOf(appResolution.entry);

  return {
    migrationsApplied: applied.length,
    signature: { storageHash: appSignatureHash },
    applied,
    summary: args.summary,
    perSpace: args.perSpace,
    ...(pathDecision !== undefined ? { pathDecision } : {}),
  };
}

/** The `db sign` advice may offer to adopt a database, or none when the change policy `change` does not permit it. */
function signCommand(
  invocation: CliInvocation,
  change: readonly ChangeStrategy[] | undefined,
): string | undefined {
  return change === undefined || change.includes('reconcile')
    ? cliCommand(invocation, 'db sign')
    : undefined;
}

/**
 * `MIGRATION.PATH_UNREACHABLE` for a space with managed storage and no migrations. The application
 * space is advised to plan its first migration; an extension space's advice is to install a version
 * of the extension that ships them.
 */
export function neverPlannedSpaceFailure(
  space: {
    readonly spaceId: string;
    readonly liveSignature: ContractSignatureRecordLike | null;
    readonly targetHash: string;
    readonly position?: DatabasePosition;
  },
  run: {
    readonly appSpaceId: string;
    readonly appSpace: PlanSpace;
    readonly migrationsDir: string;
    readonly target: MigrateTarget | undefined;
    readonly invocation: CliInvocation;
    /** The change policy in force, when the database was read; advice offers `db sign` only when it permits `reconcile`. */
    readonly change: readonly ChangeStrategy[] | undefined;
  },
): CliStructuredError {
  if (space.spaceId === run.appSpaceId) {
    return buildNeverPlannedFailure(
      space.spaceId,
      space.targetHash,
      run.migrationsDir,
      migrationPlanArguments(
        run.appSpace,
        space.position ?? databasePositionOf(space.liveSignature?.storageHash),
        planEndOf(run.target),
        signCommand(run.invocation, run.change),
      ),
      run.invocation,
    );
  }
  return errorExtensionNeverPlanned({
    spaceId: space.spaceId,
    targetHash: space.targetHash,
    command: 'db migrate',
    invocation: run.invocation,
  });
}

/**
 * `MIGRATION.PATH_UNREACHABLE` for a space with no path from its signature to its target. The
 * application space is advised to plan the missing migration; an extension space's migrations come
 * with the extension, so its advice is to install a version that has them. `fromHash` is the
 * contract the path would start from: the one the signature names.
 */
export function unreachableSpaceFailure(
  space: {
    readonly spaceId: string;
    readonly fromHash: string;
    readonly targetHash: string;
    readonly position?: DatabasePosition;
  },
  run: {
    readonly appSpaceId: string;
    readonly appSpace: PlanSpace;
    readonly target: MigrateTarget | undefined;
    readonly invocation: CliInvocation;
    /** The change policy in force, when the database was read; advice offers `db sign` only when it permits `reconcile`. */
    readonly change: readonly ChangeStrategy[] | undefined;
  },
): CliStructuredError {
  if (space.spaceId === run.appSpaceId) {
    if (haveSeparateMigrations(run.appSpace.graph, space.fromHash, space.targetHash)) {
      return buildPlanOnTopFailure(space, run, 'separate');
    }
    if (
      run.target?.kind === 'ref' &&
      hasPassed(run.appSpace.graph, space.fromHash, space.targetHash)
    ) {
      return buildPlanOnTopFailure(space, run, 'passed');
    }
    return buildPathNotFoundFailure(
      space.spaceId,
      space.fromHash,
      space.targetHash,
      migrationPlanArguments(
        run.appSpace,
        space.position ?? databasePositionOf(space.fromHash),
        planEndOf(run.target),
        signCommand(run.invocation, run.change),
      ),
      run.invocation,
    );
  }
  return errorExtensionPathUnreachable({
    spaceId: space.spaceId,
    fromHash: space.fromHash,
    targetHash: space.targetHash,
    command: 'db migrate',
    invocation: run.invocation,
  });
}

/** Where `db migrate` goes, as `migration plan` would end there: the emitted contract when it was given no other target. */
export function planEndOf(target: MigrateTarget | undefined): PlanEnd {
  if (target === undefined) return { kind: 'emitted' };
  return target.kind === 'ref'
    ? { kind: 'ref', name: target.ref.name }
    : { kind: 'contract', hash: target.hash };
}

/**
 * Build the `neverPlanned` failure raised when a contract space that
 * declares managed storage elements has no on-disk migration graph but
 * migrate was asked to reach a target hash. Extension spaces Prisma emits no DDL for never reach
 * this: they resolve declaratively (signature advances to the head ref with
 * zero operations). The `why` states only the condition; the recovery
 * sequence is `planThenApply`'s.
 *
 * @internal Exported for testing only.
 */
export function buildNeverPlannedFailure(
  spaceId: string,
  targetHash: string,
  migrationsDir: string,
  plan: MigrationPlanArguments,
  invocation: CliInvocation,
): CliStructuredError {
  const meta: PathUnreachableMeta = { spaceId, targetHash, kind: 'neverPlanned' };
  return errorPathUnreachable(
    {
      summary: `No on-disk migrations for contract space "${spaceId}"`,
      why: `migrate is replay-only: a contract space that declares managed storage elements must have an authored migration graph on disk. Space "${spaceId}" has no migrations under \`${migrationsDir}/${spaceId}/\` but its head ref targets "${targetHash}".`,
      meta,
    },
    planThenApply(plan, invocation),
  );
}

/**
 * Build the `pathUnreachable` failure raised when an emitted contract has no
 * on-disk migration edge from the current signature to the target. The `why`
 * states only the condition (no edge between the two named states, and migrate
 * replays edges rather than inventing them); the recovery sequence — plan the
 * edge, then re-apply — is `planThenApply`'s, so the
 * two read as one non-redundant plan-then-apply story.
 *
 * @internal Exported for testing only.
 */
export function buildPathNotFoundFailure(
  spaceId: string,
  fromHash: string,
  targetHash: string,
  plan: MigrationPlanArguments,
  invocation: CliInvocation,
): CliStructuredError {
  const failure = pathNotFound(spaceId, fromHash, targetHash);
  return errorPathUnreachable(
    failure,
    planThenApply(plan, invocation, { mayBePlannedBefore: plan.to.kind === 'default' }),
  );
}

/**
 * The `pathUnreachable` failure when a plan straight to the target would drop what the database has:
 * each has migrations the other lacks (`separate`), or the target is a ref still at a contract the
 * database has passed (`passed`).
 */
function buildPlanOnTopFailure(
  space: { readonly spaceId: string; readonly fromHash: string; readonly targetHash: string },
  run: {
    readonly appSpace: PlanSpace;
    readonly target: MigrateTarget | undefined;
    readonly invocation: CliInvocation;
    readonly change: readonly ChangeStrategy[] | undefined;
  },
  target: PlanOnTopReason,
): CliStructuredError {
  const failure = pathNotFound(space.spaceId, space.fromHash, space.targetHash);
  const planTo = (end: PlanEnd) =>
    migrationPlanArguments(
      run.appSpace,
      databasePositionOf(space.fromHash),
      end,
      signCommand(run.invocation, run.change),
    );
  return errorPathUnreachable(
    {
      ...failure,
      why: `${failure.why} ${PLAN_ON_TOP_WHY[target]}`,
    },
    planAgainThenApply(
      {
        toEmitted: planTo({ kind: 'emitted' }),
        toTarget: run.target === undefined ? undefined : planTo(planEndOf(run.target)),
        refName: run.target?.kind === 'ref' ? run.target.ref.name : undefined,
        reason: target,
      },
      run.invocation,
    ),
  );
}

function pathNotFound(spaceId: string, fromHash: string, targetHash: string): PathUnreachable {
  const fromText = fromHash === EMPTY_CONTRACT_HASH ? 'the empty contract' : `"${fromHash}"`;
  return {
    summary: 'Current contract has no planned migration path',
    why: `No migration edge connects ${fromText} to the target "${targetHash}" in contract space "${spaceId}". The on-disk migration graph does not join the two, and migrate replays existing edges — it never invents one.`,
    meta: { spaceId, fromHash, targetHash, kind: 'pathUnreachable' },
  };
}

function failedMigrationOnDisk(
  failed: { readonly spaceId: string; readonly edge: AggregateMigrationEdgeRef },
  migrationsDir: string,
  app: AggregateContractSpace,
): FailedMigrationOnDisk {
  return {
    directory: join(migrationsDir, failed.spaceId, failed.edge.dirName),
    replanFrom: migrationPlanReplacing(
      { graph: app.graph(), refs: app.refs, packages: app.packages },
      failed.edge,
    ),
    ...(failed.spaceId === app.spaceId ? {} : { extensionSpaceId: failed.spaceId }),
  };
}
