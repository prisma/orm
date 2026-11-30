/**
 * Backs `db init` / `db update`. Strategy: introspect → planMigration; planFromDiff-for-app + resolveRecordedPath-extensions; plan-mode + orphan-marker preflight.
 */

import type { Contract } from '@internal/contract/types';
import type { TargetBoundComponentDescriptor } from '@internal/framework-components/components';
import type {
  ControlAdapterInstance,
  ControlDriverInstance,
  ControlExtensionDescriptor,
  ControlFamilyInstance,
  DatabasePolicyDifference,
  MigrationDataLossKind,
  MigrationOperationPolicy,
  MigrationOperationSubject,
  MigrationPlannerConflict,
  MigrationPlanOperation,
  MigrationPlanSubjects,
  OperationPreview,
  ResolvedMigrationStatement,
  TargetMigrationsCapability,
} from '@internal/framework-components/control';
import {
  CONTRACT_SNAPSHOTS_DIRNAME,
  hasOperationPreview,
  isPrismaSpace,
  isStorageHashHex,
  migrationSubjectKey,
} from '@internal/framework-components/control';
import {
  type PlannerSuccess as AggregatePlan,
  type ContractMarkerRecordLike,
  type ContractSpaceAggregate,
  collectAggregateNamespaces,
  type PlannerError,
  planMigration,
  requireHeadRef,
} from '@internal/migration-tools/aggregate';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import {
  contractSnapshotDir,
  type SnapshotContentVerifier,
} from '@internal/migration-tools/contract-snapshot-store';
import { MigrationToolsError } from '@internal/migration-tools/errors';
import type { NamedRef } from '@internal/migration-tools/refs';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import { notOk, ok, type Result } from '@internal/utils/result';
import { join } from 'pathe';
import { withEditsAsWritten } from '../../utils/calls-as-written';
import { CliStructuredError, errorStatementNeedsMigrationFile } from '../../utils/cli-errors';
import { dbInitPlanningFailedError, dbInitRunnerFailureError } from '../../utils/db-init-failure';
import { dbUpdateRunnerFailureError } from '../../utils/db-update-failure';
import {
  errorExtensionNoInvariantPath,
  errorExtensionPathUnreachable,
  type UnplannableExtensionSpace,
} from '../../utils/extension-path-failure';
import { dbUpdateKeepDataEditAdvice } from '../../utils/keep-data-edit-advice';
import { planningRefusedError } from '../../utils/planning-refused-error';
import {
  type DataProtectionRefusedOperation,
  declaredSettingsText,
} from '../../utils/policy-errors';
import type { DataProtectionKey } from '../../utils/policy-settings';
import { type CliInvocation, cliCommand } from '../../utils/printed-command';
import {
  type AnswerPlanQuestions,
  askPlanQuestions,
  type ConsentedSubject,
  givenConsents,
  type PlannedQuestions,
  refuseUnusedConsents,
  removedNamespaceOf,
  type StatementContracts,
  subjectText,
} from '../statements/plan-questions';
import {
  type AppliedStatementReport,
  reportAppliedStatements,
  reportConsentStatement,
} from '../statements/report-applied-statements';
import {
  fieldConvertsInDestination,
  resolveStatements,
  type StatementOrigin,
} from '../statements/resolve-statements';
import { isPlannedStatement, type StatementText } from '../statements/statement-text';
import { reportTemporaryValues, type TemporaryValueReport } from '../statements/temporary-values';
import type {
  AskedAccessChange,
  AskedDataLoss,
  DbInitResult,
  DbInitSuccess,
  DbUpdateResult,
  DbUpdateSuccess,
  OnControlProgress,
  PerSpaceExecutionEntry,
  PlannerWarningsListener,
  UnreadableStoredFile,
  UnrecordedSnapshotListener,
} from '../types';
import {
  type ChangedStorageEntity,
  changedStorageEntities,
  whatChangedSentence,
} from './changed-storage-entities';
import {
  type BuildAggregateInputs,
  buildContractSpaceAggregate,
} from './contract-space-aggregate-loader';
import {
  type CheckedDatabasePolicies,
  checkRunPolicies,
  databasePoliciesInForce,
  forbiddingSettingsOfRun,
  permittedSettingsOfRun,
  refuseForbiddenChanges,
} from './database-policies';
import { stripOperations } from './migration-helpers';
import { structuralPathOf } from './no-invariant-path';
import {
  appSpaceOf,
  type MigrationPlanArguments,
  migrationPlanForDatabase,
  type PlanEnd,
} from './plan-arguments';
import {
  buildPerSpaceBreakdown,
  collectOrdered,
  type OrderedResolution,
  runMigration,
  runnerFailureFacts,
} from './run-migration';
import {
  readStoredContract,
  SHARED_SNAPSHOT_ANSWER,
  type StoredContract,
} from './storage-contract';
import { reportUnrecordedSnapshots } from './unrecorded-snapshots';

/**
 * Span IDs emitted via `onProgress` during the run flow.
 * Stable identifiers consumed by the structured-output renderer and by
 * tests asserting on span ids. The `apply` span itself is owned by
 * the {@link runMigration} primitive — only the introspect / plan
 * spans are emitted directly here.
 */
const SPAN_IDS = {
  introspect: 'introspect',
  plan: 'plan',
} as const;

/**
 * Inputs shared by `db init` and `db update` run flows.
 *
 * Accepts the already-validated app contract + descriptor list — the
 * loader gathers the rest from disk + descriptors. The CLI is the
 * descriptor-import boundary; everything downstream is descriptor-free.
 */
export interface ExecuteRunSharedOptions<TFamilyId extends string, TTargetId extends string>
  extends PlannerWarningsListener,
    UnrecordedSnapshotListener {
  readonly driver: ControlDriverInstance<TFamilyId, TTargetId>;
  readonly adapter: ControlAdapterInstance<TFamilyId, TTargetId>;
  readonly familyInstance: ControlFamilyInstance<TFamilyId, unknown>;
  readonly contract: Contract;
  readonly mode: 'plan' | 'apply';
  readonly migrations: TargetMigrationsCapability<
    TFamilyId,
    TTargetId,
    ControlFamilyInstance<TFamilyId, unknown>
  >;
  readonly frameworkComponents: ReadonlyArray<TargetBoundComponentDescriptor<TFamilyId, TTargetId>>;
  readonly migrationsDir: string;
  readonly extensions: ReadonlyArray<ControlExtensionDescriptor<TFamilyId, TTargetId>>;
  readonly targetId: TTargetId;
  readonly policy: MigrationOperationPolicy;
  /** The command line the advice of a failure repeats. */
  readonly invocation: CliInvocation;
  /** Content check for contract snapshots the aggregate loader resolves. */
  readonly verifySnapshotContent?: SnapshotContentVerifier;
  readonly onProgress?: OnControlProgress;
}

/**
 * `db init` takes no statements. `db update` takes the statements as the user wrote them, in
 * order, and the answer to each question its plan raises: what an operation that would lose data
 * means and, when it applies, whether an operation may change access. `acceptDataLoss` answers
 * every data-loss question with consent, and `acceptAccessChanges` every access question.
 */
export type ExecuteRunOptions<
  TFamilyId extends string,
  TTargetId extends string,
> = ExecuteRunSharedOptions<TFamilyId, TTargetId> &
  (
    | { readonly action: 'dbInit' }
    | {
        readonly action: 'dbUpdate';
        readonly statements: readonly StatementText[];
        readonly answerQuestions: AnswerPlanQuestions;
        readonly acceptDataLoss: boolean;
        readonly acceptAccessChanges: boolean;
        readonly ref?: NamedRef;
        readonly permitPolicyChange: boolean;
        readonly emittedContractHash?: string;
        readonly onUnreadableOrigin?: (unreadable: UnreadableStoredFile) => void;
      }
  );

/**
 * Loader → planner → runner pipeline shared by `db init` and `db update`.
 *
 * The pipeline:
 *
 * 1. **Load**: build a {@link ContractSpaceAggregate} from the descriptor
 *    set + on-disk on-disk artefacts. Any layout / drift / disjointness /
 *    integrity violation short-circuits with a structured error.
 * 2. **Read DB state**: marker rows (`familyInstance.readAllMarkers`)
 *    + introspected schema (`familyInstance.introspect`).
 * 3. **Plan**: {@link planMigration} chooses `resolveRecordedPath` vs
 *    `planFromDiff` per space according to `callerPolicy.ignoreGraphFor`.
 *    The app space is forced through `planFromDiff` (today's daily-driver
 *    behaviour); every extension space walks its on-disk graph via
 *    `resolveRecordedPath`.
 * 4. **Apply** (when `mode === 'apply'`): every per-space `MigrationPlan`
 *    feeds into the runner's `execute`. On a target whose DDL is
 *    transactional a failure rolls back every space's writes; otherwise
 *    the operations that already ran stay applied.
 */
export async function executeRun<TFamilyId extends string, TTargetId extends string>(
  options: ExecuteRunOptions<TFamilyId, TTargetId>,
): Promise<DbInitResult | DbUpdateResult> {
  const {
    driver,
    adapter,
    familyInstance,
    contract,
    mode,
    migrations,
    frameworkComponents,
    migrationsDir,
    extensions,
    targetId,
    policy,
    action,
    onProgress,
  } = options;

  // 1. Load aggregate from descriptors + on-disk state.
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

  // 2. Read live DB state (markers + schema).
  const markerRows = await familyInstance.readAllMarkers({ driver });
  const ref = options.action === 'dbUpdate' ? options.ref : undefined;
  const emittedContractHash =
    options.action === 'dbUpdate' ? options.emittedContractHash : undefined;
  const appSpace = appSpaceOf(aggregate, {
    hash: emittedContractHash ?? (ref === undefined ? contract.storage.storageHash : undefined),
  });
  const migrationPlan: MigrationPlanArguments = migrationPlanForDatabase(
    appSpace,
    markerRows.get(aggregate.app.spaceId),
    dbUpdatePlanEnd(ref, contract.storage.storageHash),
    cliCommand(options.invocation, 'db sign'),
  );

  // 2c. The database's policies decide whether `db update` may move it, before anything is planned.
  let checkedPolicies: CheckedDatabasePolicies | undefined;
  if (options.action === 'dbUpdate') {
    const checked = checkRunPolicies({
      command: 'db update',
      app: appSpace,
      markers: markerRows,
      inForce: databasePoliciesInForce(
        markerRows,
        aggregate.app.spaceId,
        familyInstance.markerLocation,
      ),
      ref: options.ref,
      permitPolicyChange: options.permitPolicyChange,
      overrideChangePolicy: false,
      targetHash: contract.storage.storageHash,
      invocation: options.invocation,
      migrationPlan,
    });
    if (!checked.ok) {
      return notOk(checked.failure);
    }
    checkedPolicies = checked.value;
  }
  const policiesToWrite = checkedPolicies?.toWrite;

  // 2b. The application space's origin is the contract its marker names, read from the snapshot
  // store. The planner names each subject it would lose through it, and rename statements resolve
  // against it. Without a readable snapshot every subject is a storage name, and a rename cannot
  // resolve.
  const appOrigin =
    options.action === 'dbUpdate'
      ? await readAppOrigin({
          marker: markerRows.get(aggregate.app.spaceId) ?? null,
          migrationsDir,
          deserializeContract: (json) => familyInstance.deserializeContract(json),
          ...ifDefined('verifySnapshotContent', options.verifySnapshotContent),
        })
      : undefined;
  if (
    options.action === 'dbUpdate' &&
    appOrigin?.origin.kind === 'missing' &&
    appOrigin.origin.unreadable !== undefined
  ) {
    options.onUnreadableOrigin?.({
      path: join(appOrigin.origin.snapshotDirectory, 'contract.json'),
      reason: appOrigin.origin.unreadable,
    });
  }
  const fromContract = appOrigin?.contract ?? null;
  const statementTexts = options.action === 'dbUpdate' ? options.statements : [];
  const resolveRenames = (
    texts: readonly StatementText[],
  ): readonly ResolvedMigrationStatement[] => {
    if (texts.length === 0 || appOrigin === undefined) return [];
    const resolved = resolveStatements({
      statements: texts,
      origin: appOrigin.origin,
      destination: contract,
      invocation: options.invocation,
    });
    if (!resolved.ok) {
      throw resolved.failure;
    }
    return resolved.value;
  };
  const consentTexts = statementTexts.filter((statement) => !isPlannedStatement(statement));
  const fieldConverts =
    appOrigin?.origin.kind === 'missing'
      ? fieldConvertsInDestination(statementTexts, contract)
      : [];
  const firstResolved = fieldConverts.length > 0 ? [] : resolveRenames(statementTexts);
  const needsMigrationFile =
    fieldConverts.length > 0
      ? fieldConverts
      : statementsNeedingMigrationFile(statementTexts, firstResolved);
  if (needsMigrationFile.length > 0) {
    throw errorStatementNeedsMigrationFile(
      statementTexts,
      needsMigrationFile,
      options.invocation,
      migrationPlan,
    );
  }

  // 2a. Orphan-marker pre-flight: refuse to *apply* when a marker row
  // exists for a space that is not declared in the aggregate. Plan mode
  // (`db init/update --dry-run`) must still be able to introspect the
  // aggregate plan in this state — a retired extension whose marker
  // happens to linger should not block the user from inspecting what a
  // run would do. Apply mode tells the user to clean up the orphan
  // before silently advancing the app's marker.
  if (mode === 'apply') {
    const orphanMarkerError = detectOrphanMarkers(
      aggregate,
      markerRows,
      familyInstance.markerLocation,
    );
    if (orphanMarkerError !== null) {
      throw orphanMarkerError;
    }
  }

  onProgress?.({
    action,
    kind: 'spanStart',
    spanId: SPAN_IDS.introspect,
    label: 'Introspecting database schema',
  });
  const schemaIR = await familyInstance.introspect({
    driver,
    contract: collectAggregateNamespaces(aggregate, fromContract),
  });
  onProgress?.({ action, kind: 'spanEnd', spanId: SPAN_IDS.introspect, outcome: 'ok' });

  // Every plan is checked as it is made: a `forbidden` data protection setting refuses what it
  // still loses or changes after the renames it was given, before anyone is asked about it.
  const refuseForbidden = (
    planned: PlannedRun,
    texts: readonly StatementText[],
  ): CliStructuredError | undefined => {
    if (options.action !== 'dbUpdate' || checkedPolicies === undefined) return undefined;
    const operations = (
      entries: readonly (MigrationOperationSubject & { readonly loss?: MigrationDataLossKind })[],
    ) =>
      plannedOperations(planned.orderedResolutions, entries, {
        origin: fromContract ?? EMPTY_ORIGIN,
        destination: contract,
        statements: texts,
      });
    return refuseForbiddenChanges({
      appSpaceId: aggregate.app.spaceId,
      command: 'db update',
      invocation: options.invocation,
      migrationPlan,
      forbidden: forbiddingSettingsOfRun(checkedPolicies, options.ref),
      dataLoss: operations(planned.subjects.dataLoss),
      accessChanges: operations(planned.subjects.accessChanges),
    });
  };

  // 3. Plan via aggregate planner. App is forced through planFromDiff
  // (today's `db init` / `db update` daily-driver behaviour); extensions
  // walk their on-disk migration graphs via resolveRecordedPath.
  const plan = async (
    texts: readonly StatementText[],
    resolved: readonly ResolvedMigrationStatement[],
  ): Promise<Result<PlannedRun, PlanningRefused>> => {
    onProgress?.({
      action,
      kind: 'spanStart',
      spanId: SPAN_IDS.plan,
      label: 'Planning migration',
    });
    const planned = await planMigration<TFamilyId, TTargetId>({
      aggregate,
      currentDBState: { markersBySpaceId: markerRows, schemaIntrospection: schemaIR },
      adapter,
      migrations,
      frameworkComponents,
      callerPolicy: { ignoreGraphFor: new Set([aggregate.app.spaceId]) },
      operationPolicy: policy,
      appSpace: { fromContract, statements: resolved },
      storageNameOf: (operation) => familyInstance.storageNameOf(operation),
      accessChangesOf: (operations) => familyInstance.accessChangesOf(operations),
    });
    if (!planned.ok) {
      onProgress?.({ action, kind: 'spanEnd', spanId: SPAN_IDS.plan, outcome: 'error' });
      return notOk({
        refused: mapPlannerError(planned.failure, {
          action,
          aggregate,
          markerRows,
          invocation: options.invocation,
          migrationPlan,
          statements: texts,
          resolved,
        }),
      });
    }
    onProgress?.({ action, kind: 'spanEnd', spanId: SPAN_IDS.plan, outcome: 'ok' });
    const orderedResolutions = collectOrdered(planned.value.applyOrder, planned.value.perSpace);
    const subjects: MigrationPlanSubjects =
      action === 'dbUpdate'
        ? subjectsAcrossSpaces(orderedResolutions)
        : { dataLoss: [], accessChanges: [], temporaryValues: [] };
    const operations = orderedResolutions.flatMap((r) => r.entry.displayOps);
    const labelled = <TEntry extends MigrationOperationSubject>(entries: readonly TEntry[]) =>
      entries.map((entry) => ({
        ...entry,
        label: operations[entry.operationIndex]?.label ?? JSON.stringify(entry.subject),
      }));
    const run: PlannedRun = {
      planned: planned.value,
      orderedResolutions,
      subjects,
      dataLoss: labelled(subjects.dataLoss).map((entry) => ({ ...entry, loss: entry.loss })),
      accessChanges: labelled(subjects.accessChanges),
      temporaryValues: subjects.temporaryValues,
      ...ifDefined(
        'namespaces',
        orderedResolutions.find(({ spaceId }) => spaceId === aggregate.app.spaceId)?.entry
          .namespaces,
      ),
    };
    const refused = refuseForbidden(run, texts.filter(isPlannedStatement));
    return refused === undefined ? ok(run) : notOk({ refused });
  };

  const first = await plan(statementTexts, firstResolved);
  if (!first.ok) {
    return notOk(first.failure.refused);
  }
  let run = first.value;
  let plannedTexts: readonly StatementText[] = statementTexts.filter(isPlannedStatement);
  let consented: readonly ConsentedSubject[] = [];
  const permitted = checkedPolicies === undefined ? [] : permittedSettingsOfRun(checkedPolicies);
  const consentAll =
    options.action === 'dbUpdate'
      ? {
          delete: options.acceptDataLoss || permitted.includes('dataLoss'),
          allow: options.acceptAccessChanges || permitted.includes('accessWidening'),
        }
      : { delete: false, allow: false };
  // 3a. Questions: an apply of `db update` asks what each operation that would lose data means,
  // and whether each that would change access may run, before it applies anything. A dry run asks
  // nothing and lists them.
  if (options.action === 'dbUpdate' && mode === 'apply') {
    const answered = await askPlanQuestions({
      plan: run,
      askAccess: true,
      canConvert: false,
      statements: plannedTexts,
      preAnswers: consentTexts,
      consentAll,
      origin: fromContract ?? EMPTY_ORIGIN,
      originKnown: fromContract !== null,
      destination: contract,
      ...ifDefined(
        'sharedSnapshotAnswer',
        markerRows.get(aggregate.app.spaceId)?.storageHash === contract.storage.storageHash
          ? SHARED_SNAPSHOT_ANSWER
          : undefined,
      ),
      answer: options.answerQuestions,
      keepDataEditAdvice: dbUpdateKeepDataEditAdvice(options.invocation, migrationPlan),
      migrationPlan,
      invocation: options.invocation,
      replan: (planned) => plan([...consentTexts, ...planned], resolveRenames(planned)),
    });
    if (!answered.ok) {
      if (CliStructuredError.is(answered.failure)) {
        throw answered.failure;
      }
      return notOk(answered.failure.refused);
    }
    run = answered.value.plan;
    plannedTexts = answered.value.statements;
    consented = answered.value.consented;
  }
  if (options.action === 'dbUpdate' && mode === 'plan') {
    const refused = refuseUnusedConsents({
      plan: run,
      statements: statementTexts,
      contracts: {
        origin: fromContract ?? EMPTY_ORIGIN,
        destination: contract,
        statements: plannedTexts,
      },
    });
    if (!refused.ok) {
      throw refused.failure;
    }
    consented = givenConsents({
      plan: run,
      statements: statementTexts,
      consentAll,
      contracts: {
        origin: fromContract ?? EMPTY_ORIGIN,
        destination: contract,
        statements: plannedTexts,
      },
    });
  }
  const { planned, orderedResolutions } = run;
  const plannerWarnings = aggregatePlannerWarnings(orderedResolutions);
  if (plannerWarnings !== undefined) options.onPlannerWarnings?.(plannerWarnings);

  // The destination's structural shape comes from the app's plan — its
  // `destination` is the storage hash users see in CLI output.
  const appResolution = orderedResolutions.find((r) => r.spaceId === aggregate.app.spaceId);
  if (!appResolution) {
    throw new InvariantError(
      'Aggregate planner returned no plan for the app space — the planner is supposed to always emit one.',
    );
  }
  const appPlan = appResolution.entry.plan;
  const appliedStatements =
    action === 'dbUpdate'
      ? [
          ...reportAppliedStatements(
            appResolution.entry.appliedStatements,
            fromContract,
            contract,
            operationsBefore(orderedResolutions, aggregate.app.spaceId),
          ),
          ...consented.map((entry) =>
            reportConsentStatement(
              entry,
              entry.verb === 'allow' && entry.operationIndex !== undefined
                ? [entry.operationIndex]
                : run.subjects.dataLoss
                    .filter(
                      ({ subject }) =>
                        migrationSubjectKey(subject) === migrationSubjectKey(entry.subject),
                    )
                    .map(({ operationIndex }) => operationIndex),
            ),
          ),
        ]
      : undefined;
  const contractsAsked = {
    origin: fromContract ?? EMPTY_ORIGIN,
    destination: contract,
    statements: plannedTexts,
  };
  const namespaceAnswersOf = (subject: MigrationOperationSubject['subject']) =>
    ifDefined('removedNamespace', removedNamespaceOf(subject, run.namespaces));
  const asked = <TEntry extends MigrationOperationSubject>(entries: readonly TEntry[]) =>
    entries.map((entry) => ({
      ...entry,
      text: subjectText(entry.subject, contractsAsked),
      ...namespaceAnswersOf(entry.subject),
    }));
  const databaseStorageHash =
    action === 'dbUpdate' ? recordedDatabaseContract(aggregate, markerRows) : undefined;
  const originStorageHash =
    action === 'dbUpdate' ? markerRows.get(aggregate.app.spaceId)?.storageHash : undefined;
  const subjects =
    action === 'dbUpdate'
      ? {
          dataLoss: asked(run.subjects.dataLoss),
          accessChanges: asked(run.subjects.accessChanges),
          temporaryValues: reportTemporaryValues(run.subjects.temporaryValues, contract),
          ...ifDefined('namespaces', run.namespaces),
        }
      : undefined;

  // 4. Plan-mode: surface aggregate operations without applying.
  if (mode === 'plan') {
    const aggregateOps = orderedResolutions.flatMap((r) => r.entry.displayOps);
    const preview = hasOperationPreview(familyInstance)
      ? familyInstance.toOperationPreview(aggregateOps)
      : undefined;
    const perSpace = buildPerSpaceBreakdown(orderedResolutions, aggregate.app.spaceId, {
      includeMarkers: false,
    });
    const summary = `Planned ${aggregateOps.length} operation(s) across ${orderedResolutions.length} space(s)`;
    return wrapPlanResult({
      operations: aggregateOps,
      destination: appPlan.destination,
      preview,
      perSpace,
      summary,
      appliedStatements,
      subjects,
      databaseStorageHash,
      originStorageHash,
      migrationPlan: action === 'dbUpdate' ? migrationPlan : undefined,
      permitted,
    });
  }

  // 5. Run mode: hand off to the shared `runMigration` primitive.
  // The runner-driving tail is identical for `db init` / `db update` /
  // `migrate` — only how each caller produces `perSpacePlans`
  // differs (planFromDiff + resolveRecordedPath via planMigration here;
  // resolveRecordedPath only for migrate). Each caller produces
  // perSpacePlans differently; this helper handles the shared run tail.
  await reportUnrecordedSnapshots(
    orderedResolutions,
    migrationsDir,
    options.verifySnapshotContent,
    options.onUnrecordedSnapshot,
  );
  const applied = await runMigration({
    aggregate,
    perSpacePlans: planned.perSpace,
    applyOrder: planned.applyOrder,
    driver,
    familyInstance,
    migrations,
    frameworkComponents,
    policy,
    ...ifDefined('databasePolicies', policiesToWrite?.policies),
    ...ifDefined('expectedDatabasePolicies', checkedPolicies?.inForce),
    action,
    ...ifDefined('onProgress', onProgress),
  });
  if (!applied.ok) {
    const facts = await withEditsAsWritten(
      runnerFailureFacts(applied.failure, orderedResolutions, fromContract ?? undefined),
    );
    return notOk(
      action === 'dbInit'
        ? dbInitRunnerFailureError(applied.failure, facts, options.invocation)
        : dbUpdateRunnerFailureError(applied.failure, facts, {
            migrationPlan,
            invocation: options.invocation,
          }),
    );
  }

  const aggregateOps = applied.value.orderedResolutions.flatMap((r) => r.entry.displayOps);
  const signedWithoutOperations =
    action === 'dbUpdate' &&
    applied.value.totalOpsExecuted === 0 &&
    markerRows.get(aggregate.app.spaceId)?.storageHash !== appPlan.destination.storageHash;
  const runSummary =
    action === 'dbInit'
      ? `Applied ${applied.value.totalOpsExecuted} operation(s) across ${applied.value.orderedResolutions.length} space(s), database signed`
      : signedWithoutOperations
        ? `The storage the contract describes changed, but the database needs no operation for it, so none ran and the database was signed with the new contract. ${whatChangedSentence(fromContract, contract)}`
        : applied.value.totalOpsExecuted === 0
          ? `Database already matches contract across ${applied.value.orderedResolutions.length} space(s), signature updated`
          : `Applied ${applied.value.totalOpsExecuted} operation(s) across ${applied.value.orderedResolutions.length} space(s), signature updated`;
  const policiesText =
    policiesToWrite === undefined ? undefined : declaredSettingsText(policiesToWrite.differences);
  const summary =
    policiesText === undefined
      ? runSummary
      : signedWithoutOperations
        ? `${runSummary} Policies updated: ${policiesText}.`
        : `${runSummary}; policies updated: ${policiesText}`;

  return wrapApplyResult({
    operations: aggregateOps,
    destination: appPlan.destination,
    operationsPlanned: applied.value.totalOpsPlanned,
    operationsExecuted: applied.value.totalOpsExecuted,
    perSpace: applied.value.perSpace,
    summary,
    appliedStatements,
    subjects,
    databaseStorageHash,
    originStorageHash,
    migrationPlan: action === 'dbUpdate' ? migrationPlan : undefined,
    changedStorageEntities: signedWithoutOperations
      ? changedStorageEntities(fromContract, contract)
      : undefined,
    databasePoliciesUpdated: policiesToWrite?.differences,
    permitted,
  });
}

/** The origin of a database whose marker names no readable contract: no models. */
const EMPTY_ORIGIN = { domain: { namespaces: {} }, storage: { namespaces: {} } };

/** The planner refused to plan: the error the command reports. */
interface PlanningRefused {
  readonly refused: CliStructuredError;
}

/** A plan of every space, and what it would lose and whose access it would change. */
interface PlannedRun extends PlannedQuestions {
  readonly planned: AggregatePlan;
  readonly orderedResolutions: readonly OrderedResolution[];
  readonly subjects: MigrationPlanSubjects;
}

/**
 * The contract the application space's marker names, from the local snapshot
 * store, or where it was looked for and why it could not be used.
 */
async function readAppOrigin(input: {
  readonly marker: ContractMarkerRecordLike | null;
  readonly migrationsDir: string;
  readonly deserializeContract: (json: unknown) => Contract;
  readonly verifySnapshotContent?: SnapshotContentVerifier;
}): Promise<{ readonly origin: StatementOrigin; readonly contract: Contract | null }> {
  const snapshotsDir = join(input.migrationsDir, CONTRACT_SNAPSHOTS_DIRNAME);
  if (input.marker === null) {
    const origin: StatementOrigin = {
      kind: 'missing',
      hash: null,
      snapshotDirectory: snapshotsDir,
      unreadable: undefined,
    };
    return { origin, contract: null };
  }
  const hash = input.marker.storageHash;
  if (!isStorageHashHex(hash)) {
    return {
      origin: { kind: 'missing', hash, snapshotDirectory: snapshotsDir, unreadable: undefined },
      contract: null,
    };
  }
  const snapshotDirectory = contractSnapshotDir(input.migrationsDir, hash);
  let stored: StoredContract;
  try {
    stored = await readStoredContract({
      migrationsDir: input.migrationsDir,
      hash,
      deserializeContract: input.deserializeContract,
      ...ifDefined('verifySnapshotContent', input.verifySnapshotContent),
    });
  } catch (error) {
    if (!MigrationToolsError.is(error)) throw error;
    return {
      origin: { kind: 'missing', hash, snapshotDirectory, unreadable: error.why },
      contract: null,
    };
  }
  if (stored.kind === 'read') {
    return { origin: { kind: 'contract', contract: stored.contract }, contract: stored.contract };
  }
  const unreadable = stored.kind === 'unreadable' ? stored.reason : undefined;
  return { origin: { kind: 'missing', hash, snapshotDirectory, unreadable }, contract: null };
}

/**
 * The operations of a plan that `entries` name, each with its space and its subject as the user
 * names it. `entries` index the operations of every space, in apply order.
 */
function plannedOperations(
  orderedResolutions: readonly OrderedResolution[],
  entries: readonly (MigrationOperationSubject & { readonly loss?: MigrationDataLossKind })[],
  contracts: StatementContracts,
): readonly DataProtectionRefusedOperation[] {
  const placed = orderedResolutions.flatMap((resolution) =>
    resolution.entry.displayOps.map((operation) => ({ spaceId: resolution.spaceId, operation })),
  );
  return entries.map(({ operationIndex, subject, loss }) => {
    const at = placed[operationIndex];
    if (at === undefined) {
      throw new InvariantError(
        `Unreachable: the plan names operation ${operationIndex}, which it does not hold`,
      );
    }
    return {
      spaceId: at.spaceId,
      operationId: at.operation.id,
      subject: subjectText(subject, contracts),
      label: at.operation.label,
      ...ifDefined('loss', loss),
    };
  });
}

/** How many operations the spaces applied before `spaceId` list ahead of it in `operations`. */
function operationsBefore(
  orderedResolutions: readonly OrderedResolution[],
  spaceId: string,
): number {
  const position = orderedResolutions.findIndex((resolution) => resolution.spaceId === spaceId);
  return orderedResolutions
    .slice(0, position)
    .reduce((count, resolution) => count + resolution.entry.displayOps.length, 0);
}

/**
 * What the planned operations lose and whose access they change, across every space, each at its
 * position in the operations the result reports.
 */
function subjectsAcrossSpaces(
  orderedResolutions: readonly OrderedResolution[],
): MigrationPlanSubjects {
  const offset = <TEntry extends MigrationOperationSubject>(
    resolution: OrderedResolution,
    entries: readonly TEntry[],
  ) =>
    entries.map((entry) => ({
      ...entry,
      operationIndex:
        entry.operationIndex + operationsBefore(orderedResolutions, resolution.spaceId),
    }));
  return {
    dataLoss: orderedResolutions.flatMap((resolution) =>
      offset(resolution, resolution.entry.dataLoss),
    ),
    accessChanges: orderedResolutions.flatMap((resolution) =>
      offset(resolution, resolution.entry.accessChanges),
    ),
    temporaryValues: orderedResolutions.flatMap((resolution) =>
      offset(resolution, resolution.entry.temporaryValues),
    ),
  };
}

function aggregatePlannerWarnings(
  orderedResolutions: readonly OrderedResolution[],
): readonly MigrationPlannerConflict[] | undefined {
  const warnings = orderedResolutions.flatMap((r) => r.entry.warnings ?? []);
  return warnings.length > 0 ? warnings : undefined;
}

/**
 * Compare the live marker rows, kept in `markerLocation`, against the aggregate's
 * declared contract spaces. Any marker row whose `space` is not a space of
 * the aggregate is an "orphan" — typically a marker left behind by
 * an extension that was removed from `extensions` without first
 * cleaning up its on-disk migrations / database tables.
 *
 * Returns a {@link CliStructuredError} envelope (code
 * `MIGRATION.CONTRACT_SPACE_VIOLATION`, `kind: 'orphanMarker'`) for the
 * first orphan it finds, or `null`
 * when every marker row maps to a declared contract space. Mirrors the M2
 * `runContractSpaceVerifierMarkerCheck` envelope so downstream
 * tooling (integration tests, JSON consumers) keeps asserting on the
 * same shape.
 */
function detectOrphanMarkers(
  aggregate: ContractSpaceAggregate,
  markerRows: ReadonlyMap<string, unknown>,
  markerLocation: string,
): CliStructuredError | null {
  const aggregateSpaceIds = new Set<string>([
    aggregate.app.spaceId,
    ...aggregate.extensions.map((m) => m.spaceId),
  ]);
  const orphans: string[] = [];
  for (const [spaceId, row] of markerRows) {
    if (
      row !== null &&
      row !== undefined &&
      !aggregateSpaceIds.has(spaceId) &&
      !isPrismaSpace(spaceId)
    ) {
      orphans.push(spaceId);
    }
  }
  if (orphans.length === 0) return null;
  orphans.sort((a, b) => a.localeCompare(b));
  const summary =
    orphans.length === 1
      ? `Orphan contract-space marker detected for "${orphans[0]}"`
      : `Orphan contract-space markers detected for ${orphans.length} spaces`;
  return new CliStructuredError('MIGRATION.CONTRACT_SPACE_VIOLATION', summary, {
    why: `The database has \`${markerLocation}\` rows for spaces (${orphans
      .map((s) => `"${s}"`)
      .join(
        ', ',
      )}) that are not declared in the project's \`extensions\`. The aggregate pipeline refuses to advance markers it cannot account for.`,
    fix: `Either re-declare the missing extension(s) in \`extensions\` (so the aggregate owns them again), or remove the orphan marker row(s) from \`${markerLocation}\` once you have confirmed the corresponding tables can be safely retired.`,
    docsUrl: 'https://pris.ly/contract-spaces',
    meta: {
      violations: orphans.map((spaceId) => ({ kind: 'orphanMarker', spaceId })),
    },
  });
}

function mapPlannerError(
  error: PlannerError,
  context: {
    readonly action: 'dbInit' | 'dbUpdate';
    readonly aggregate: ContractSpaceAggregate;
    readonly markerRows: ReadonlyMap<string, { readonly storageHash: string }>;
    readonly invocation: CliInvocation;
    /** The `migration plan` that takes the database where `db update` was going. */
    readonly migrationPlan: MigrationPlanArguments;
    readonly statements: readonly StatementText[];
    readonly resolved: readonly ResolvedMigrationStatement[];
  },
): CliStructuredError {
  if (error.kind === 'planFromDiffFailed') {
    return context.action === 'dbInit'
      ? dbInitPlanningFailedError(error.conflicts, {
          migrationPlanOrigin: context.migrationPlan.from,
          invocation: context.invocation,
        })
      : planningRefusedError(error.conflicts, {
          invocation: context.invocation,
          migrationPlan: context.migrationPlan,
          statements: context.statements,
          resolved: context.resolved,
        });
  }
  if (error.kind === 'policyConflict') {
    throw new InvariantError(
      `The planner refused the planning policy db init and db update give it, which plans the app space from the diff and walks every extension space's graph: ${error.detail}`,
    );
  }
  const space = context.aggregate.extensions.find(({ spaceId }) => spaceId === error.spaceId);
  if (space === undefined) {
    throw new InvariantError(
      `The planner named extension space "${error.spaceId}", which the aggregate does not hold.`,
    );
  }
  const headRef = requireHeadRef(space);
  const unplannable: UnplannableExtensionSpace = {
    spaceId: error.spaceId,
    fromHash: context.markerRows.get(error.spaceId)?.storageHash ?? EMPTY_CONTRACT_HASH,
    targetHash: headRef.hash,
    command: context.action === 'dbInit' ? 'db init' : 'db update',
    invocation: context.invocation,
  };
  if (error.kind === 'extensionPathUnreachable') {
    return errorExtensionPathUnreachable(unplannable);
  }
  return errorExtensionNoInvariantPath({
    ...unplannable,
    required: headRef.invariants,
    missing: error.missingInvariants,
    structuralPath: structuralPathOf(space.graph(), unplannable.fromHash, unplannable.targetHash),
  });
}

function wrapPlanResult(args: {
  readonly operations: readonly MigrationPlanOperation[];
  readonly destination: { readonly storageHash: string; readonly profileHash?: string };
  readonly preview: OperationPreview | undefined;
  readonly perSpace: readonly PerSpaceExecutionEntry[];
  readonly summary: string;
  /** `undefined` for `db init`, which reports no statements. */
  readonly appliedStatements: readonly AppliedStatementReport[] | undefined;
  /** `undefined` for `db init`, which reports no data loss. */
  readonly subjects:
    | MigrationPlanSubjects<AskedDataLoss, AskedAccessChange, TemporaryValueReport>
    | undefined;
  /** `undefined` for `db init`, which prints no `migration plan`. */
  readonly databaseStorageHash: string | undefined;
  /** `undefined` for `db init`, and for a database with no marker. */
  readonly originStorageHash: string | undefined;
  /** `undefined` for `db init`. */
  readonly migrationPlan: MigrationPlanArguments | undefined;
  readonly permitted: readonly DataProtectionKey[];
}): DbInitResult | DbUpdateResult {
  const success: DbInitSuccess | DbUpdateSuccess = {
    mode: 'plan',
    ...(args.permitted.length > 0 ? { permitted: args.permitted } : {}),
    ...ifDefined('databaseStorageHash', args.databaseStorageHash),
    ...ifDefined('originStorageHash', args.originStorageHash),
    ...ifDefined('migrationPlan', args.migrationPlan),
    ...ifDefined('appliedStatements', args.appliedStatements),
    ...args.subjects,
    plan: {
      operations: stripOperations(args.operations),
      ...ifDefined('preview', args.preview),
    },
    destination: {
      storageHash: args.destination.storageHash,
      ...ifDefined('profileHash', args.destination.profileHash),
    },
    perSpace: args.perSpace,
    summary: args.summary,
  };
  return ok(success);
}

function wrapApplyResult(args: {
  readonly operations: readonly MigrationPlanOperation[];
  readonly destination: { readonly storageHash: string; readonly profileHash?: string };
  readonly operationsPlanned: number;
  readonly operationsExecuted: number;
  readonly perSpace: readonly PerSpaceExecutionEntry[];
  readonly summary: string;
  /** `undefined` for `db init`, which reports no statements. */
  readonly appliedStatements: readonly AppliedStatementReport[] | undefined;
  /** `undefined` for `db init`, which reports no data loss. */
  readonly subjects:
    | MigrationPlanSubjects<AskedDataLoss, AskedAccessChange, TemporaryValueReport>
    | undefined;
  /** `undefined` for `db init`, which prints no `migration plan`. */
  readonly databaseStorageHash: string | undefined;
  /** `undefined` for `db init`, and for a database with no marker. */
  readonly originStorageHash: string | undefined;
  /** `undefined` for `db init`. */
  readonly migrationPlan: MigrationPlanArguments | undefined;
  /** Set when `db update` signed the database with a changed contract and ran no operation. */
  readonly changedStorageEntities: readonly ChangedStorageEntity[] | undefined;
  readonly databasePoliciesUpdated: readonly DatabasePolicyDifference[] | undefined;
  readonly permitted: readonly DataProtectionKey[];
}): DbInitResult | DbUpdateResult {
  const success: DbInitSuccess | DbUpdateSuccess = {
    mode: 'apply',
    ...(args.permitted.length > 0 ? { permitted: args.permitted } : {}),
    ...ifDefined('databasePoliciesUpdated', args.databasePoliciesUpdated),
    ...ifDefined('databaseStorageHash', args.databaseStorageHash),
    ...ifDefined('originStorageHash', args.originStorageHash),
    ...ifDefined('migrationPlan', args.migrationPlan),
    ...ifDefined('changedStorageEntities', args.changedStorageEntities),
    ...ifDefined('appliedStatements', args.appliedStatements),
    ...args.subjects,
    plan: { operations: stripOperations(args.operations) },
    destination: {
      storageHash: args.destination.storageHash,
      ...ifDefined('profileHash', args.destination.profileHash),
    },
    execution: {
      operationsPlanned: args.operationsPlanned,
      operationsExecuted: args.operationsExecuted,
    },
    marker: args.destination.profileHash
      ? { storageHash: args.destination.storageHash, profileHash: args.destination.profileHash }
      : { storageHash: args.destination.storageHash },
    perSpace: args.perSpace,
    summary: args.summary,
  };
  return ok(success);
}

/**
 * Where `db update` goes, as `migration plan` would end there: the ref `--to` named, a contract a
 * migration records, or else the emitted contract, the only other contract `db update` moves to.
 */
function dbUpdatePlanEnd(ref: NamedRef | undefined, targetHash: string): PlanEnd {
  return ref === undefined
    ? { kind: 'contract', hash: targetHash }
    : { kind: 'ref', name: ref.name };
}

/** The contract the application space's database is at, when a migration records it. */
function recordedDatabaseContract(
  aggregate: ContractSpaceAggregate,
  markerRows: ReadonlyMap<string, { readonly storageHash: string }>,
): string | undefined {
  const hash = markerRows.get(aggregate.app.spaceId)?.storageHash;
  return hash !== undefined && aggregate.app.graph().nodes.has(hash) ? hash : undefined;
}

/**
 * The convert and backfill statements of `texts` that ask for code the user writes in a migration
 * file: every one but a variant convert, which rewrites a stored value the contracts already give.
 * `resolved` are the planned statements of `texts`, resolved in the order given.
 */
function statementsNeedingMigrationFile(
  texts: readonly StatementText[],
  resolved: readonly ResolvedMigrationStatement[],
): readonly StatementText[] {
  const planned = texts.filter(isPlannedStatement);
  return planned.filter((_, index) => {
    const statement = resolved[index];
    return (
      statement !== undefined &&
      statement.kind !== 'rename' &&
      !(statement.kind === 'convert' && statement.entity === 'model')
    );
  });
}
