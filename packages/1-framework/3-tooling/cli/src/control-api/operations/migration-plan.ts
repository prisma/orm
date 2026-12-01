/**
 * Policy core of `migration plan`: resolves from/to contracts, runs the planner legs, and writes the planned migration packages.
 */

import { readFile } from 'node:fs/promises';
import type { PrismaConfig } from '@internal/config/config-types';
import type { Contract, ContractWithDomain } from '@internal/contract/types';
import {
  createControlStack,
  hasOperationPreview,
  type MigrationDataLossKind,
  type MigrationPlanNamespaces,
  type MigrationPlannerConflict,
  type MigrationPlanOperation,
  type MigrationTemporaryValue,
  migrationSubjectKey,
  type OperationPreview,
  type ResolvedMigrationStatement,
  type SchemaOwnership,
} from '@internal/framework-components/control';
import { snapshotsImportPathFrom } from '@internal/migration-tools/contract-snapshot-store';
import { computeMigrationHash } from '@internal/migration-tools/hash';
import { deriveProvidedInvariants } from '@internal/migration-tools/invariants';
import { formatMigrationDirName, writeMigrationPackage } from '@internal/migration-tools/io';
import type { MigrationMetadata } from '@internal/migration-tools/metadata';
import { writeMigrationTs } from '@internal/migration-tools/migration-ts';
import type { NamedRef } from '@internal/migration-tools/refs';
import { castAs } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import { notOk, ok, type Result } from '@internal/utils/result';
import type { FutureCase } from '@internal/utils/types';
import { type } from 'arktype';
import { join, relative } from 'pathe';
import { andList } from '../../utils/and-list';
import {
  type CliErrorConflict,
  CliStructuredError,
  errorContractValidationFailed,
  errorFileNotFound,
  errorMigrationPlanningFailed,
  errorPlanProducedNoOperations,
  errorTargetMigrationNotSupported,
  type PlanDestination,
} from '../../utils/cli-errors';
import {
  contractTypesModuleOf,
  getTargetMigrations,
  migrationDirResolutionFor,
  migrationModuleOf,
  resolveContractPath,
  resolveMigrationPaths,
} from '../../utils/command-helpers';
import { contractValidationMeta } from '../../utils/contract-validation-meta';
import { toExtensionInputs } from '../../utils/extension-pack-inputs';
import { assertFrameworkComponentsCompatible } from '../../utils/framework-components';
import { migrationPlanKeepDataEditAdvice } from '../../utils/keep-data-edit-advice';
import { planningRefusedError } from '../../utils/planning-refused-error';
import type { DataProtectionRefusedOperation } from '../../utils/policy-errors';
import {
  type CliInvocation,
  cliCommand,
  cliInvocation,
  selfEmitCommand,
} from '../../utils/printed-command';
import { snapshotVerifierFor } from '../../utils/snapshot-content-verification';
import {
  type AnswerPlanQuestions,
  askPlanQuestions,
  type DeleteUnavailable,
  dataLossQuestion,
  labelsText,
  type PlannedAccessChange,
  type PlannedDataLoss,
  type PlannedSubject,
  subjectText,
} from '../statements/plan-questions';
import {
  type AppliedStatementReport,
  reportAppliedStatements,
  reportConsentStatement,
} from '../statements/report-applied-statements';
import { resolveStatements } from '../statements/resolve-statements';
import { statementFlag } from '../statements/statement-flag';
import {
  ENTITY_WORDS,
  isKnownKind,
  isPlannedStatement,
  type StatementText,
} from '../statements/statement-text';
import { reportTemporaryValues, type TemporaryValueReport } from '../statements/temporary-values';
import type { ControlClient } from '../types';
import { errorFromCaught, readFailureReportedAsItself } from './caught-errors';
import {
  type ChangedStorageEntity,
  changedStorageEntities,
  whatChangedSentence,
} from './changed-storage-entities';
import {
  buildContractSpaceAggregate,
  loadContractSpaceAggregateForCli,
} from './contract-space-aggregate-loader';
import {
  type ContractSpaceSeedPhaseRecord,
  runContractSpaceSeedPhase,
} from './contract-space-seed-phase';
import { forbiddingSettingsOfRef, refuseForbiddenChanges } from './database-policies';
import { type OfflinePlanner, planOffline, type TargetMigrationsApi } from './offline-plan';
import { migrationPlanFromRun, migrationPlanTo } from './plan-arguments';
import {
  type DefaultOriginForks,
  type FromResolution,
  resolveFromForPlan,
  resolveToForPlan,
} from './plan-resolution';
import { renderSnapshotDeclarations } from './snapshot-declarations';
import { type ContractIR, type PendingContractIR, recordStorageContract } from './storage-contract';

function isEnoent(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

export interface MigrationPlanOptions {
  readonly config: PrismaConfig;
  /** Directory the command was invoked from. */
  readonly cwd: string;
  /** The `--config` the command was given, repeated in the command that runs a written `migration.ts`. */
  readonly configPath?: string;
  readonly name?: string;
  readonly from?: string;
  readonly to?: string;
  /**
   * The statements as the user wrote them, in the order given. A `rename`
   * resolves against the origin and destination contracts before anything is
   * written; a `delete` answers the question about the subject it names, and
   * one that answers no question, or an `allow`, which `migration plan` never
   * asks for, fails with `MIGRATION.STATEMENT_ANSWERS_NO_QUESTION`.
   */
  readonly statements?: readonly StatementText[];
  /**
   * Asks what each operation that would lose data means, before anything is
   * written. A delete answer consents to the loss; a rename answer is planned
   * again with the other renames and must remove the loss.
   */
  readonly answerQuestions: AnswerPlanQuestions;
  /** Renders the declarations of the destination snapshot from its `contract.json`. */
  readonly client: Pick<ControlClient, 'renderContractDts'>;
}

type PlannerSuccess = {
  readonly plannedOps: readonly MigrationPlanOperation[];
  /** The operations the result lists: those that resolved and each unfilled placeholder that names the operation it stands for. */
  readonly listedOps: readonly OperationSummary[];
  readonly migrationTsContent: string;
  readonly hasPlaceholders: boolean;
  readonly appliedStatements: readonly AppliedStatementReport[];
  /** The operations that would lose data, positioned in the plan's operations. */
  readonly dataLoss: readonly PlannedDataLoss[];
  /** The operations that would change who can read or write data, positioned in the plan's operations. */
  readonly accessChanges: readonly PlannedAccessChange[];
  readonly temporaryValues: readonly TemporaryValueReport[];
  /** The new required fields the plan gives a temporary value, as the planner reports them. */
  readonly plannedTemporaryValues: readonly MigrationTemporaryValue[];
  /** The namespaces the plan removes and adds, when the planner reports them. */
  readonly namespaces?: MigrationPlanNamespaces;
  /** What the planner flagged without refusing to plan it. */
  readonly plannerWarnings: readonly MigrationPlannerConflict[];
};

function placeholderSummary(
  planned: string,
  packageDirs: readonly string[],
  invocation: CliInvocation,
): string {
  const commands = packageDirs
    .map((dir) => `\`${selfEmitCommand(invocation, join(dir, 'migration.ts'))}\``)
    .join(' and ');
  return `Planned ${planned} with placeholder(s) — edit migration.ts, then run ${commands} to self-emit`;
}

/** The invocation the plan's printed commands repeat: `migration plan` takes no `--db`. */
function invocationOf(options: MigrationPlanOptions): CliInvocation {
  return cliInvocation(
    { cwd: options.cwd, configPath: options.configPath, config: options.config },
    undefined,
  );
}

/** The origin of a plan from an empty database: no models, so no statement resolves. */
const EMPTY_ORIGIN: ContractWithDomain = {
  domain: { namespaces: {} },
  storage: { namespaces: {} },
};

/**
 * Where a `migration plan` leg plans from: an empty database, an empty database toward the `db`
 * ref's contract (the automatic baseline), or an earlier contract the planner diffs against.
 */
type PlanLegOrigin =
  | { readonly kind: 'empty' }
  | { readonly kind: 'baseline' }
  | { readonly kind: 'contract'; readonly contract: Contract };

/** Where a plan starts, as the resolution of its origin gives it. */
export function planOrigin(resolution: FromResolution): {
  readonly fromHash: string | null;
  readonly fromContract: Contract | null;
  readonly fromContractInStore: boolean;
  readonly isAutoBaseline: boolean;
  readonly fromDefaulted: boolean;
  readonly forks: DefaultOriginForks | undefined;
} {
  const start = {
    fromHash: resolution.fromHash,
    fromContract: resolution.fromContract,
    fromContractInStore: false,
    isAutoBaseline: false,
    fromDefaulted: false,
    forks: undefined,
  };
  switch (resolution.kind) {
    case 'greenfield':
      return { ...start, fromDefaulted: resolution.defaulted };
    case 'graph-node':
      return { ...start, forks: resolution.defaultOriginForks };
    case 'ref':
      return { ...start, fromContractInStore: true, forks: resolution.defaultOriginForks };
    case 'auto-baseline':
      return { ...start, fromContractInStore: true, isAutoBaseline: true };
    default: {
      const later: FutureCase = resolution.kind;
      throw new InvariantError(`The plan's origin resolved to a resolution of kind "${later}".`);
    }
  }
}

async function runPlannerLeg(
  planner: OfflinePlanner,
  migrations: TargetMigrationsApi,
  frameworkComponents: ReturnType<typeof assertFrameworkComponentsCompatible>,
  contract: Contract,
  origin: PlanLegOrigin,
  destination: PlanDestination,
  statements: readonly ResolvedMigrationStatement[],
  spaceId: string,
  ownership: SchemaOwnership,
  snapshotsImportPath: string,
  migrationModule: string,
  refused: (conflicts: readonly MigrationPlannerConflict[]) => CliStructuredError = (conflicts) =>
    errorMigrationPlanningFailed({ conflicts: castAs<readonly CliErrorConflict[]>(conflicts) }),
): Promise<Result<PlannerSuccess, CliStructuredError>> {
  const fromContract = origin.kind === 'contract' ? origin.contract : null;
  const plannerResult = planOffline({
    planner,
    migrations,
    frameworkComponents,
    contract,
    fromContract,
    statements,
    spaceId,
    ownership,
    snapshotsImportPath,
  });
  if (plannerResult.kind === 'failure') {
    return notOk(refused(plannerResult.conflicts));
  }

  // The operation at each position of the plan, or `undefined` where it is an unfilled placeholder.
  let resolved: readonly (MigrationPlanOperation | undefined)[] = [];
  // The operation each unfilled placeholder stands for, when its call names it.
  let standingFor: readonly (OperationSummary | undefined)[] = [];
  let hasPlaceholders = false;
  try {
    const settled = await Promise.allSettled(plannerResult.plan.operations);
    for (const entry of settled) {
      if (entry.status === 'fulfilled') continue;
      const reason: unknown = entry.reason;
      if (!CliStructuredError.is(reason)) throw reason;
      if (reason.code !== 'MIGRATION.UNFILLED_PLACEHOLDER') throw reason;
      hasPlaceholders = true;
    }
    resolved = settled.map((entry) => (entry.status === 'fulfilled' ? entry.value : undefined));
    standingFor = settled.map((entry) =>
      entry.status === 'rejected' ? placeholderOperationOf(entry.reason) : undefined,
    );
  } catch (e) {
    // A planner whose `operations` accessor throws synchronously on an unfilled placeholder
    // exposes no operations at all.
    if (CliStructuredError.is(e) && e.code === 'MIGRATION.UNFILLED_PLACEHOLDER') {
      hasPlaceholders = true;
      resolved = [];
    } else {
      throw e;
    }
  }
  if (!hasPlaceholders && resolved.length === 0 && origin.kind === 'empty') {
    return notOk(errorPlanProducedNoOperations(destination));
  }

  const plannedOps = resolved.filter((op): op is MigrationPlanOperation => op !== undefined);
  const listed = resolved.map((op, index) =>
    op === undefined
      ? standingFor[index]
      : { id: op.id, label: op.label, operationClass: op.operationClass },
  );
  const position = resolvedPositions(listed);
  return ok({
    plannedOps,
    listedOps: listed.filter((op): op is OperationSummary => op !== undefined),
    migrationTsContent: plannerResult.plan.renderTypeScript(migrationModule),
    hasPlaceholders,
    dataLoss: plannerResult.dataLoss.map(
      ({ operationIndex, subject, loss, label, keepDataAdvice, keepDataEdit }) => ({
        operationIndex: position(operationIndex),
        subject,
        loss,
        label,
        ...ifDefined('keepDataAdvice', keepDataAdvice),
        ...ifDefined('keepDataEdit', keepDataEdit),
      }),
    ),
    accessChanges: plannerResult.accessChanges.map(({ operationIndex, subject, widens }) => {
      const label = listed[operationIndex]?.label;
      if (label === undefined) {
        throw new InvariantError(
          `Unreachable: the planner lists an access change at operation ${operationIndex}, which it did not plan`,
        );
      }
      return { operationIndex: position(operationIndex), subject, widens, label };
    }),
    appliedStatements: reportAppliedStatements(
      plannerResult.appliedStatements.map((applied) => ({
        ...applied,
        operationIndexes: applied.operationIndexes.flatMap((index) => {
          const at = position(index);
          return at === undefined ? [] : [at];
        }),
      })),
      fromContract,
      contract,
      0,
    ),
    temporaryValues: reportTemporaryValues(plannerResult.temporaryValues, contract),
    plannedTemporaryValues: plannerResult.temporaryValues,
    ...ifDefined('namespaces', plannerResult.namespaces),
    plannerWarnings: plannerResult.warnings ?? [],
  });
}

/**
 * Maps a position in the plan's operations to the position of that operation among those that
 * resolved, which is what a result's `operations` lists: `undefined` for an unfilled placeholder.
 */
function resolvedPositions(
  resolved: readonly (OperationSummary | undefined)[],
): (planIndex: number) => number | undefined {
  const positions: (number | undefined)[] = [];
  let next = 0;
  for (const op of resolved) {
    positions.push(op === undefined ? undefined : next);
    if (op !== undefined) next += 1;
  }
  return (planIndex) => positions[planIndex];
}

type OperationSummary = Pick<MigrationPlanOperation, 'id' | 'label' | 'operationClass'>;

const PlaceholderOperation = type({
  code: "'MIGRATION.UNFILLED_PLACEHOLDER'",
  meta: {
    operation: {
      id: 'string',
      label: 'string',
      operationClass: "'additive' | 'widening' | 'destructive' | 'data'",
    },
  },
});

/** The operation an unfilled placeholder's rejection says it stands for, when it says. */
function placeholderOperationOf(reason: unknown): OperationSummary | undefined {
  if (!CliStructuredError.is(reason)) return undefined;
  const read = PlaceholderOperation({ code: reason.code, meta: reason.meta ?? {} });
  return read instanceof type.errors ? undefined : read.meta.operation;
}

async function writePlannedMigrationPackage(
  packageDir: string,
  fromHash: string | null,
  toHash: string,
  createdAt: Date,
  leg: PlannerSuccess,
): Promise<void> {
  const opsForWrite = leg.hasPlaceholders ? [] : leg.plannedOps;
  const metadataWithInvariants: Omit<MigrationMetadata, 'migrationHash'> = {
    from: fromHash,
    to: toHash,
    providedInvariants: deriveProvidedInvariants(opsForWrite),
    createdAt: createdAt.toISOString(),
  };
  const metadata: MigrationMetadata = {
    ...metadataWithInvariants,
    migrationHash: computeMigrationHash(metadataWithInvariants, opsForWrite),
  };
  await writeMigrationPackage(packageDir, metadata, opsForWrite);
  await writeMigrationTs(packageDir, leg.migrationTsContent);
}

/**
 * Asks about every operation of the planned legs that would lose data, until each is answered,
 * before anything is written. A delete answer consents to the loss of its subject. A rename or
 * convert typed at the prompt is a statement the plan did not have, so the delta is planned again
 * with every statement, and the loss it answered must be gone.
 */
async function answerPlannedDataLoss(input: {
  readonly baseline: PlannerSuccess | undefined;
  readonly delta: PlannerSuccess | undefined;
  readonly statements: readonly StatementText[];
  readonly consents: readonly StatementText[];
  readonly origin: ContractWithDomain;
  readonly originKnown: boolean;
  readonly destination: ContractWithDomain;
  readonly answer: AnswerPlanQuestions;
  readonly invocation: CliInvocation;
  /** Set when a delete answer cannot be planned: why, and what the user can do instead. */
  readonly deleteUnavailable: DeleteUnavailable | undefined;
  readonly planDelta: (
    statements: readonly StatementText[],
  ) => Promise<Result<PlannerSuccess, CliStructuredError>>;
}): Promise<
  Result<
    {
      readonly delta: PlannerSuccess | undefined;
      readonly deletes: readonly AppliedStatementReport[];
    },
    CliStructuredError
  >
> {
  const legs = (delta: PlannerSuccess | undefined) => ({
    delta,
    dataLoss: [...(input.baseline?.dataLoss ?? []), ...(delta?.dataLoss ?? [])],
    accessChanges: [],
    ...ifDefined('namespaces', delta?.namespaces),
    temporaryValues: delta?.plannedTemporaryValues ?? [],
  });
  const answered = await askPlanQuestions({
    plan: legs(input.delta),
    askAccess: false,
    canConvert: true,
    ...ifDefined('deleteUnavailable', input.deleteUnavailable),
    statements: input.statements,
    preAnswers: input.consents,
    consentAll: { delete: false, allow: false },
    origin: input.origin,
    originKnown: input.originKnown,
    destination: input.destination,
    answer: input.answer,
    keepDataEditAdvice: migrationPlanKeepDataEditAdvice(input.invocation),
    invocation: input.invocation,
    replan: async (statements) => {
      const replanned = await input.planDelta(statements);
      return replanned.ok ? ok(legs(replanned.value)) : replanned;
    },
  });
  if (!answered.ok) return answered;
  const { delta } = answered.value.plan;
  const deletes = answered.value.consented.map((consented) =>
    reportConsentStatement(
      consented,
      (delta?.dataLoss ?? [])
        .filter(
          (loss) => migrationSubjectKey(loss.subject) === migrationSubjectKey(consented.subject),
        )
        .flatMap(({ operationIndex }) => (operationIndex === undefined ? [] : [operationIndex])),
    ),
  );
  return ok({ delta, deletes });
}

export interface MigrationPlanResult {
  readonly ok: boolean;
  readonly noOp: boolean;
  readonly from: string | null;
  readonly to: string;
  readonly dir?: string;
  readonly baselineDir?: string;
  /**
   * Extension-space migration packages materialised onto disk during this
   * `plan` run. Each entry names a `migrations/<spaceId>/<dirName>/`
   * tree the framework wrote alongside the app-space migration directory.
   * Empty when the project has no extension packs declaring a contract
   * space, or when every extension-space package is already on disk.
   *
   * Surfacing these in the result (rather than only via `ui.step` log
   * lines) makes the cross-space side effect explicit to JSON consumers
   * and the success-summary renderer — the same cross-space side effect
   * that `migrate` will replay.
   */
  readonly emittedExtensionDirs: readonly { readonly spaceId: string; readonly dirName: string }[];
  readonly operations: readonly {
    readonly id: string;
    readonly label: string;
    readonly operationClass: string;
  }[];
  /**
   * Operations of the auto-baseline package when this run wrote two packages
   * (`baselineDir` + `dir`). Kept separate from `operations` (the app-space
   * delta) so consumers keep reading `operations` as "the change", while
   * renderers and the destructive warn-summary still cover everything the
   * run wrote.
   */
  readonly baselineOperations?: readonly {
    readonly id: string;
    readonly label: string;
    readonly operationClass: string;
  }[];
  /**
   * Family-agnostic textual preview of the migration plan operations.
   * Replaces the previous `sql?: readonly string[]` field; consumers should
   * read `result.preview?.statements`.
   */
  readonly preview?: OperationPreview;
  readonly summary: string;
  /**
   * Origin-resolution caveats the user must see, e.g. the default `db` ref
   * sitting behind the graph tip. Rendered as warn summaries by the human
   * presentation and carried verbatim for JSON consumers.
   */
  readonly warnings?: readonly string[];
  /** What the planner flagged without refusing to plan it, as `db update` and `db init` list it. */
  readonly plannerWarnings?: readonly MigrationPlannerConflict[];
  /**
   * When true, `migration.ts` was written but contains unfilled
   * `placeholder(...)` calls. The user must edit the file and then run
   * `node migration.ts` to self-emit `ops.json` / `migration.json`.
   */
  readonly pendingPlaceholders?: boolean;
  /** With `pendingPlaceholders`: the written directories whose `migration.ts` has unfilled slots. */
  readonly placeholderDirs?: readonly string[];
  /**
   * True when no `--from` was given and no `db` ref existed, so the origin
   * defaulted to the empty contract. Absent when the user named the origin.
   */
  readonly fromDefaulted?: boolean;
  /**
   * The statements the plan applied, in the order given, each with the
   * family's description and its number of operations. Empty when no
   * `--rename` was given.
   */
  readonly appliedStatements: readonly AppliedStatementReport[];
  /** The new required fields whose existing rows the plan gives a temporary value. */
  readonly temporaryValues: readonly TemporaryValueReport[];
  /**
   * The storage entities that differ between the origin and the destination. Empty when nothing was written (`noOp`), since the storage hashes are equal. A written migration whose `operations` is empty still lists them. A coordinate in the unbound namespace has no `namespaceId`, since that id is internal.
   */
  readonly changedStorageEntities: readonly ChangedStorageEntity[];
  readonly timings: {
    readonly total: number;
  };
}

export async function executeMigrationPlanCommand(
  options: MigrationPlanOptions,
  startTime: number,
  callbacks?: {
    readonly onContextResolved?: (ctx: {
      readonly configPath: string;
      readonly contractPath: string;
      readonly appMigrationsRelative: string;
    }) => void;
    readonly onSeeded?: (record: ContractSpaceSeedPhaseRecord) => void;
  },
): Promise<Result<MigrationPlanResult, CliStructuredError>> {
  // Guard the whole command, including the mutation prologue (context
  // resolution, from/to resolution, the contract-space seed phase): a throw
  // anywhere must surface as notOk(CliStructuredError), never as an
  // unhandled rejection past the Result contract.
  try {
    return await executeMigrationPlanCommandInner(options, startTime, callbacks);
  } catch (error) {
    return notOk(
      errorFromCaught(error, (message) => `Unexpected error during migration plan: ${message}`),
    );
  }
}

async function executeMigrationPlanCommandInner(
  options: MigrationPlanOptions,
  startTime: number,
  callbacks?: {
    readonly onContextResolved?: (ctx: {
      readonly configPath: string;
      readonly contractPath: string;
      readonly appMigrationsRelative: string;
    }) => void;
    readonly onSeeded?: (record: ContractSpaceSeedPhaseRecord) => void;
  },
): Promise<Result<MigrationPlanResult, CliStructuredError>> {
  const config = options.config;
  const cwd = options.cwd;
  const migrationModule = migrationModuleOf(config);
  if (!migrationModule.ok) {
    return migrationModule;
  }
  const typesModule = contractTypesModuleOf(config);
  if (!typesModule.ok) {
    return typesModule;
  }
  const { configPath, migrationsDir, appMigrationsDir, appMigrationsRelative } =
    resolveMigrationPaths(config, cwd);

  const contractPathAbsolute = resolveContractPath(config);
  const contractPath = relative(cwd, contractPathAbsolute);

  callbacks?.onContextResolved?.({ configPath, contractPath, appMigrationsRelative });

  // Load contract file (the "to" contract)
  let contractJsonContent: string;
  try {
    contractJsonContent = await readFile(contractPathAbsolute, 'utf-8');
  } catch (error) {
    if (isEnoent(error)) {
      return notOk(
        errorFileNotFound(contractPathAbsolute, {
          why: `Contract file not found at ${contractPathAbsolute}`,
          fix: `Run \`${cliCommand(invocationOf(options), 'contract emit')}\` to generate ${contractPath}, or update \`config.contract.output\` in ${configPath}`,
        }),
      );
    }
    return notOk(errorFromCaught(error, (message) => `Failed to read contract file: ${message}`));
  }

  // Construct the family instance up-front so on-disk contract reads cross the
  // serializer seam at the read site, not after the planner has already
  // started dispatching on raw shapes. See TML-2536.
  const stack = createControlStack(config);
  const familyInstance = config.family.create(stack);
  const controlAdapter = config.adapter.create(stack);

  let emittedContractJson: unknown;
  let toContract: Contract;
  try {
    emittedContractJson = castAs<unknown>(JSON.parse(contractJsonContent));
    toContract = familyInstance.deserializeContract(emittedContractJson);
  } catch (error) {
    const asItself = readFailureReportedAsItself(error, contractPathAbsolute);
    if (asItself !== undefined) return notOk(asItself);
    return notOk(
      errorContractValidationFailed(
        `Contract at ${contractPathAbsolute} failed to deserialize: ${error instanceof Error ? error.message : String(error)}`,
        { where: { path: contractPathAbsolute }, meta: contractValidationMeta(error) },
      ),
    );
  }

  const rawStorageHash = toContract.storage?.storageHash;
  if (typeof rawStorageHash !== 'string') {
    return notOk(
      errorContractValidationFailed('Contract is missing storageHash', {
        where: { path: contractPathAbsolute },
      }),
    );
  }
  let toStorageHash: string = rawStorageHash;

  // A destination named by `--to` resolves through the snapshot store, so its
  // entry already exists; only the emitted contract needs a snapshot written.
  let destinationInStore = false;

  const verifySnapshotContent = snapshotVerifierFor(config);
  const tolerantAggregateResult = await loadContractSpaceAggregateForCli({
    targetId: config.target.targetId,
    migrationsDir,
    appContract: toContract,
    extensions: config.extensions ?? [],
    deserializeContract: (json: unknown) => familyInstance.deserializeContract(json),
    ...ifDefined('verifySnapshotContent', verifySnapshotContent),
  });
  if (!tolerantAggregateResult.ok) {
    return notOk(tolerantAggregateResult.failure);
  }
  const resolutionSpace = tolerantAggregateResult.value.app;

  const migrationDirResolution = migrationDirResolutionFor(config, cwd);
  const resolutionResult = await resolveFromForPlan({
    optionsFrom: options.from,
    space: resolutionSpace,
    migrationDirResolution,
    invocation: invocationOf(options),
  });

  if (!resolutionResult.ok) {
    return notOk(resolutionResult.failure);
  }
  const fromResolution = resolutionResult.value;

  const warnings: string[] = [];
  const plannerWarnings: MigrationPlannerConflict[] = [];
  const warnForks = (forks: {
    readonly refName: string;
    readonly refHash: string;
    readonly outgoingTo: readonly string[];
  }): void => {
    warnings.push(
      `The default origin ref '${forks.refName}' points at ${forks.refHash}, which already has a migration leading to ${forks.outgoingTo.join(', ')}. Planning from it forks the migration graph; pass --from to choose the origin explicitly.`,
    );
  };

  const { fromHash, fromContract, fromContractInStore, isAutoBaseline, fromDefaulted, forks } =
    planOrigin(fromResolution);
  if (forks !== undefined) warnForks(forks);
  const resolvedFrom = resolutionResult.value;
  const fromOrigin: PlanLegOrigin =
    resolvedFrom.fromContract === null
      ? { kind: 'empty' }
      : { kind: 'contract', contract: resolvedFrom.fromContract };

  let toRef: NamedRef | undefined;
  // `--to <ref>` swaps the planner destination to an arbitrary resolved
  // contract (e.g. an ancestor / rollback target). The from-side resolution
  // above is untouched; only the destination + its snapshot store entry
  // change.
  if (options.to !== undefined) {
    const toResolution = await resolveToForPlan(options.to, {
      space: resolutionSpace,
      migrationDirResolution,
      invocation: invocationOf(options),
    });
    if (!toResolution.ok) {
      return notOk(toResolution.failure);
    }
    toContract = toResolution.value.contract;
    toStorageHash = toResolution.value.hash;
    destinationInStore = true;
    toRef = toResolution.value.ref;
  }

  // Statements resolve against the two contracts now settled, before anything
  // is written. A plan from an empty database has no model to rename.
  let statements: readonly ResolvedMigrationStatement[] = [];
  const statementTexts = options.statements ?? [];
  const consentTexts = statementTexts.filter((statement) => !isPlannedStatement(statement));
  if (statementTexts.length > 0) {
    const resolved = resolveStatements({
      statements: statementTexts,
      origin: { kind: 'contract', contract: fromContract ?? EMPTY_ORIGIN },
      destination: toContract,
    });
    if (!resolved.ok) {
      return notOk(resolved.failure);
    }
    statements = resolved.value;
  }
  const refusedWith =
    (texts: readonly StatementText[], resolved: readonly ResolvedMigrationStatement[]) =>
    (conflicts: readonly MigrationPlannerConflict[]) =>
      planningRefusedError(conflicts, {
        invocation: invocationOf(options),
        migrationPlan: {
          from: migrationPlanFromRun(options.from, fromResolution),
          to:
            options.to === undefined
              ? { kind: 'default' }
              : { kind: 'reference', reference: options.to },
        },
        statements: texts,
        resolved,
      });

  const sameStorage = fromHash === toStorageHash && fromContract !== null;
  const renderDestinationDeclarations = () =>
    renderSnapshotDeclarations({
      client: options.client,
      contractJson: emittedContractJson,
      contractJsonPath: contractPathAbsolute,
      typesModule: typesModule.value,
    });
  let destinationDeclarations: string | null = null;
  if (!destinationInStore && fromHash !== toStorageHash) {
    const rendered = await renderDestinationDeclarations();
    if (!rendered.ok) {
      return notOk(rendered.failure);
    }
    destinationDeclarations = rendered.value;
  }

  // Phase 1 — seed: unconditionally re-emit per-space pinned artifacts
  // (contract.json / contract.d.ts / refs/head.json) and materialise any
  // descriptor-shipped migration packages not yet on disk. Runs before
  // the no-op check so that an extension bump alone (with no structural
  // app-space change) still re-pins extension artifacts on disk.
  const canonicalExtensionInputs = toExtensionInputs(config.extensions ?? []);
  const seedResult = await runContractSpaceSeedPhase({
    migrationsDir,
    extensions: canonicalExtensionInputs,
  });
  for (const record of seedResult.seeded) {
    callbacks?.onSeeded?.(record);
  }
  const emittedExtensionDirs = seedResult.seeded.flatMap((r) =>
    r.newMigrationDirs.map((dirName) => ({ spaceId: r.spaceId, dirName })),
  );

  // Check for no-op (same hash means no changes). Auto-baseline is exempt:
  // an empty graph with db ref at the current contract still needs a
  // null → fromHash baseline bundle so migrate can anchor the signature.
  const noChangesDetected = (): MigrationPlanResult => ({
    ok: true,
    noOp: true,
    from: fromHash,
    to: toStorageHash,
    operations: [],
    emittedExtensionDirs,
    ...(warnings.length > 0 ? { warnings } : {}),
    ...(plannerWarnings.length > 0 ? { plannerWarnings } : {}),
    appliedStatements: [],
    temporaryValues: [],
    changedStorageEntities: [],
    summary: 'No changes detected between contracts',
    timings: { total: Date.now() - startTime },
  });
  if (fromHash === toStorageHash && !isAutoBaseline && statements.length === 0 && !sameStorage) {
    return ok(noChangesDetected());
  }

  // Check target supports migrations
  const migrations = getTargetMigrations(config.target);
  if (!migrations) {
    return notOk(
      errorTargetMigrationNotSupported({
        why: `Target "${config.target.id}" does not support migrations`,
      }),
    );
  }

  // Phase 2 — load: build the aggregate against the now-consistent disk
  // state that phase 1 just seeded. The seed phase guarantees every
  // declared extension has its head ref pinned, so the loader's
  // declaredButUnmigrated precheck always passes here. The app contract
  // was already routed through `familyInstance.deserializeContract` at the
  // read site above (see TML-2536), so it's the hydrated `Contract`
  // here — no second validation pass needed.
  const aggregateResult = await buildContractSpaceAggregate({
    targetId: config.target.targetId,
    migrationsDir,
    appContract: toContract,
    extensions: config.extensions ?? [],
    deserializeContract: (json: unknown) => familyInstance.deserializeContract(json),
    ...ifDefined('verifySnapshotContent', verifySnapshotContent),
  });
  if (!aggregateResult.ok) {
    return notOk(aggregateResult.failure);
  }
  const aggregate = aggregateResult.value;

  const frameworkComponents = assertFrameworkComponentsCompatible(
    config.family.familyId,
    config.target.targetId,
    [config.target, config.adapter, ...(config.extensions ?? [])],
  );

  async function writeDestinationSnapshot(destHash: string): Promise<void> {
    if (destinationDeclarations === null) {
      return;
    }
    await recordDestinationSnapshot(
      destHash,
      { contract: emittedContractJson, contractDts: destinationDeclarations },
      false,
    );
  }

  async function recordDestinationSnapshot(
    destHash: string,
    contractIR: ContractIR | PendingContractIR,
    answered: boolean,
  ): Promise<void> {
    const recorded = await recordStorageContract({
      config,
      migrationsDir,
      hash: destHash,
      contractIR,
      answered,
    });
    if (!recorded.ok) throw recorded.failure;
    if (recorded.value.warning !== undefined) warnings.push(recorded.value.warning);
  }

  try {
    const plannedOperations = (
      leg: PlannerSuccess,
      entries: readonly (PlannedSubject & { readonly loss?: MigrationDataLossKind | undefined })[],
      planned: readonly StatementText[],
    ): readonly DataProtectionRefusedOperation[] =>
      entries.map((entry) => ({
        spaceId: aggregate.app.spaceId,
        ...ifDefined(
          'operationId',
          entry.operationIndex === undefined ? undefined : leg.listedOps[entry.operationIndex]?.id,
        ),
        subject: subjectText(entry.subject, {
          origin: fromContract ?? EMPTY_ORIGIN,
          destination: toContract,
          statements: planned,
        }),
        label: entry.label,
        ...ifDefined('loss', entry.loss),
      }));
    const refuseForbidden = (leg: PlannerSuccess, planned: readonly StatementText[]) =>
      toRef === undefined
        ? undefined
        : refuseForbiddenChanges({
            appSpaceId: aggregate.app.spaceId,
            command: 'migration plan',
            invocation: invocationOf(options),
            migrationPlan: {
              from: migrationPlanFromRun(options.from, fromResolution),
              to: migrationPlanTo(
                { graph: resolutionSpace.graph(), refs: resolutionSpace.refs },
                { kind: 'ref', name: toRef.name },
              ),
            },
            forbidden: forbiddingSettingsOfRef(toRef),
            dataLoss: plannedOperations(leg, leg.dataLoss, planned),
            accessChanges: plannedOperations(leg, leg.accessChanges, planned),
          });
    const planLeg = async (
      texts: readonly StatementText[],
      ...args: Parameters<typeof runPlannerLeg>
    ): Promise<Result<PlannerSuccess, CliStructuredError>> => {
      const leg = await runPlannerLeg(...args);
      if (!leg.ok) return leg;
      const refused = refuseForbidden(leg.value, texts.filter(isPlannedStatement));
      return refused === undefined ? leg : notOk(refused);
    };
    const planner = migrations.createPlanner(controlAdapter);
    const planDestination: PlanDestination = {
      hash: toStorageHash,
      isEmitted: options.to === undefined,
    };
    const answerDataLoss = (
      baseline: PlannerSuccess | undefined,
      delta: PlannerSuccess | undefined,
      planDelta: (
        texts: readonly StatementText[],
        resolved: readonly ResolvedMigrationStatement[],
      ) => Promise<Result<PlannerSuccess, CliStructuredError>>,
    ) =>
      answerPlannedDataLoss({
        baseline,
        delta,
        statements: statementTexts.filter(isPlannedStatement),
        consents: consentTexts,
        origin: fromContract ?? EMPTY_ORIGIN,
        originKnown: true,
        destination: toContract,
        answer: options.answerQuestions,
        invocation: invocationOf(options),
        deleteUnavailable:
          fromHash === toStorageHash ? sameStorageDelete(invocationOf(options)) : undefined,
        planDelta: async (planned) => {
          const resolved = resolveStatements({
            statements: planned,
            origin: { kind: 'contract', contract: fromContract ?? EMPTY_ORIGIN },
            destination: toContract,
          });
          if (!resolved.ok) return resolved;
          return planDelta([...consentTexts, ...planned], resolved.value);
        },
      });

    const sameStorageRefusalOf = (leg: Pick<PlannerSuccess, 'dataLoss' | 'plannedOps'>) =>
      sameStorageRefusal(
        leg,
        fromContract ?? EMPTY_ORIGIN,
        toContract,
        statementTexts.filter(isPlannedStatement),
        invocationOf(options),
      );
    /** A loss between contracts of the same storage that no answer the command offers can settle. */
    const unanswerableSameStorageLoss = (leg: PlannerSuccess): CliStructuredError | undefined => {
      if (fromHash !== toStorageHash) return undefined;
      const contracts = {
        origin: fromContract ?? EMPTY_ORIGIN,
        destination: toContract,
        statements: statementTexts.filter(isPlannedStatement),
        canConvert: true,
        originKnown: true,
        temporaryValues: [],
        deleteUnavailable: sameStorageDelete(invocationOf(options)),
      };
      const unanswerable = leg.dataLoss.filter(
        (loss) => dataLossQuestion(loss, contracts).verbs.length === 0,
      );
      return unanswerable.length > 0
        ? sameStorageRefusalOf({ ...leg, dataLoss: unanswerable })
        : undefined;
    };

    if (isAutoBaseline && fromHash !== null && fromContract !== null && fromContractInStore) {
      const deltaTimestamp = new Date();
      const baselineTimestamp = new Date(deltaTimestamp.getTime() - 60_000);
      const baselineDirName = formatMigrationDirName(baselineTimestamp, 'baseline');
      const deltaDirName = formatMigrationDirName(deltaTimestamp, options.name ?? 'migration');
      const baselinePackageDir = join(appMigrationsDir, baselineDirName);
      const deltaPackageDir = join(appMigrationsDir, deltaDirName);

      const baselineLeg = await planLeg(
        [],
        planner,
        migrations,
        frameworkComponents,
        fromContract,
        { kind: 'baseline' },
        { hash: fromHash, isEmitted: false },
        [],
        aggregate.app.spaceId,
        aggregate,
        snapshotsImportPathFrom(baselinePackageDir, migrationsDir),
        migrationModule.value,
      );
      if (!baselineLeg.ok) {
        return baselineLeg;
      }

      const planBaselineDelta = (
        texts: readonly StatementText[],
        resolved: readonly ResolvedMigrationStatement[],
      ) =>
        planLeg(
          texts,
          planner,
          migrations,
          frameworkComponents,
          aggregate.app.contract(),
          fromOrigin,
          planDestination,
          resolved,
          aggregate.app.spaceId,
          aggregate,
          snapshotsImportPathFrom(deltaPackageDir, migrationsDir),
          migrationModule.value,
          refusedWith(texts, resolved),
        );
      const plannedDelta = await planBaselineDelta(statementTexts, statements);
      if (!plannedDelta.ok) {
        return plannedDelta;
      }
      const unanswerable = unanswerableSameStorageLoss(plannedDelta.value);
      if (unanswerable !== undefined) return notOk(unanswerable);

      const answered = await answerDataLoss(
        baselineLeg.value,
        plannedDelta.value,
        planBaselineDelta,
      );
      if (!answered.ok) {
        return notOk(answered.failure);
      }
      const answeredDelta = answered.value.delta ?? plannedDelta.value;
      if (fromHash === toStorageHash && answeredDelta.plannedOps.length > 0) {
        return notOk(sameStorageRefusalOf(answeredDelta));
      }
      const deltaLeg = fromHash === toStorageHash ? undefined : answeredDelta;
      const deletes = answered.value.deletes;
      plannerWarnings.push(
        ...baselineLeg.value.plannerWarnings,
        ...(deltaLeg?.plannerWarnings ?? []),
      );

      await writePlannedMigrationPackage(
        baselinePackageDir,
        null,
        fromHash,
        baselineTimestamp,
        baselineLeg.value,
      );

      if (deltaLeg === undefined) {
        if (!destinationInStore) {
          // This run planned from the snapshot under this hash and answered every question it asked.
          await recordDestinationSnapshot(
            toStorageHash,
            { contract: emittedContractJson, renderContractDts: renderDestinationDeclarations },
            true,
          );
        }
        const statementsWithoutOperations = reportAppliedStatements(
          statements.map((statement) => ({ statement, operationIndexes: [] })),
          fromContract,
          aggregate.app.contract(),
          0,
        );
        const baselineOps = baselineLeg.value.hasPlaceholders ? [] : baselineLeg.value.plannedOps;
        if (baselineLeg.value.hasPlaceholders) {
          const baselineDir = relative(cwd, baselinePackageDir);
          const result: MigrationPlanResult = {
            ok: true,
            noOp: false,
            from: fromHash,
            to: toStorageHash,
            dir: baselineDir,
            baselineDir,
            operations: baselineLeg.value.listedOps,
            emittedExtensionDirs,
            ...(warnings.length > 0 ? { warnings } : {}),
            ...(plannerWarnings.length > 0 ? { plannerWarnings } : {}),
            pendingPlaceholders: true,
            placeholderDirs: [baselineDir],
            appliedStatements: [...statementsWithoutOperations, ...deletes],
            temporaryValues: baselineLeg.value.temporaryValues,
            changedStorageEntities: changedStorageEntities(fromContract, toContract),
            summary: placeholderSummary('baseline', [baselinePackageDir], invocationOf(options)),
            timings: { total: Date.now() - startTime },
          };
          return ok(result);
        }

        const preview = hasOperationPreview(familyInstance)
          ? familyInstance.toOperationPreview(baselineOps)
          : undefined;
        const result: MigrationPlanResult = {
          ok: true,
          noOp: false,
          from: fromHash,
          to: toStorageHash,
          baselineDir: relative(cwd, baselinePackageDir),
          operations: baselineOps.map((op) => ({
            id: op.id,
            label: op.label,
            operationClass: op.operationClass,
          })),
          emittedExtensionDirs,
          ...(preview !== undefined ? { preview } : {}),
          ...(warnings.length > 0 ? { warnings } : {}),
          ...(plannerWarnings.length > 0 ? { plannerWarnings } : {}),
          appliedStatements: [...statementsWithoutOperations, ...deletes],
          temporaryValues: baselineLeg.value.temporaryValues,
          changedStorageEntities: changedStorageEntities(fromContract, toContract),
          summary: buildAutoBaselinePlanSummary(baselineOps.length, 0, emittedExtensionDirs.length),
          timings: { total: Date.now() - startTime },
        };
        return ok(result);
      }

      await writePlannedMigrationPackage(
        deltaPackageDir,
        fromHash,
        toStorageHash,
        deltaTimestamp,
        deltaLeg,
      );
      await writeDestinationSnapshot(toStorageHash);

      const baselineOps = baselineLeg.value.hasPlaceholders ? [] : baselineLeg.value.plannedOps;
      const deltaOps = deltaLeg.hasPlaceholders ? [] : deltaLeg.plannedOps;
      if (baselineLeg.value.hasPlaceholders || deltaLeg.hasPlaceholders) {
        const baselineDir = relative(cwd, baselinePackageDir);
        const deltaDir = relative(cwd, deltaPackageDir);
        const result: MigrationPlanResult = {
          ok: true,
          noOp: false,
          from: fromHash,
          to: toStorageHash,
          dir: deltaDir,
          baselineDir,
          operations: deltaLeg.listedOps,
          baselineOperations: baselineLeg.value.listedOps,
          emittedExtensionDirs,
          ...(warnings.length > 0 ? { warnings } : {}),
          ...(plannerWarnings.length > 0 ? { plannerWarnings } : {}),
          pendingPlaceholders: true,
          placeholderDirs: [
            ...(baselineLeg.value.hasPlaceholders ? [relative(cwd, baselinePackageDir)] : []),
            ...(deltaLeg.hasPlaceholders ? [relative(cwd, deltaPackageDir)] : []),
          ],
          appliedStatements: [...deltaLeg.appliedStatements, ...deletes],
          temporaryValues: deltaLeg.temporaryValues,
          changedStorageEntities: changedStorageEntities(fromContract, toContract),
          summary: placeholderSummary(
            'baseline + migration',
            [baselinePackageDir, deltaPackageDir],
            invocationOf(options),
          ),
          timings: { total: Date.now() - startTime },
        };
        return ok(result);
      }

      // The preview covers both legs — the consented destructive baseline DDL
      // must appear in the statements a user reads before applying.
      const preview = hasOperationPreview(familyInstance)
        ? familyInstance.toOperationPreview([...baselineOps, ...deltaOps])
        : undefined;
      const result: MigrationPlanResult = {
        ok: true,
        noOp: false,
        from: fromHash,
        to: toStorageHash,
        dir: relative(cwd, deltaPackageDir),
        baselineDir: relative(cwd, baselinePackageDir),
        operations: deltaOps.map((op) => ({
          id: op.id,
          label: op.label,
          operationClass: op.operationClass,
        })),
        baselineOperations: baselineOps.map((op) => ({
          id: op.id,
          label: op.label,
          operationClass: op.operationClass,
        })),
        emittedExtensionDirs,
        ...(preview !== undefined ? { preview } : {}),
        ...(warnings.length > 0 ? { warnings } : {}),
        ...(plannerWarnings.length > 0 ? { plannerWarnings } : {}),
        appliedStatements: [...deltaLeg.appliedStatements, ...deletes],
        temporaryValues: deltaLeg.temporaryValues,
        ...withNoOperationsReport(
          buildAutoBaselinePlanSummary(
            baselineOps.length,
            deltaOps.length,
            emittedExtensionDirs.length,
          ),
          deltaOps.length === 0,
          fromContract,
          toContract,
        ),
        timings: { total: Date.now() - startTime },
      };
      return ok(result);
    }

    const timestamp = new Date();
    const slug = options.name ?? 'migration';
    const dirName = formatMigrationDirName(timestamp, slug);
    const packageDir = join(appMigrationsDir, dirName);

    const planDelta = (
      texts: readonly StatementText[],
      resolved: readonly ResolvedMigrationStatement[],
    ) =>
      planLeg(
        texts,
        planner,
        migrations,
        frameworkComponents,
        aggregate.app.contract(),
        fromOrigin,
        planDestination,
        resolved,
        aggregate.app.spaceId,
        aggregate,
        snapshotsImportPathFrom(packageDir, migrationsDir),
        migrationModule.value,
        refusedWith(texts, resolved),
      );
    const plannedDelta = await planDelta(statementTexts, statements);
    if (!plannedDelta.ok) {
      return plannedDelta;
    }
    const unanswerable = unanswerableSameStorageLoss(plannedDelta.value);
    if (unanswerable !== undefined) return notOk(unanswerable);
    const answered = await answerDataLoss(undefined, plannedDelta.value, planDelta);
    if (!answered.ok) {
      return notOk(answered.failure);
    }
    const deltaLeg = answered.value.delta ?? plannedDelta.value;
    const deletes = answered.value.deletes;
    plannerWarnings.push(...deltaLeg.plannerWarnings);

    if (fromHash === toStorageHash && deltaLeg.plannedOps.length > 0) {
      return notOk(sameStorageRefusalOf(deltaLeg));
    }
    if (
      !deltaLeg.hasPlaceholders &&
      deltaLeg.plannedOps.length === 0 &&
      fromHash === toStorageHash
    ) {
      if (sameStorage && !destinationInStore) {
        // This run planned from the snapshot under this hash and answered every question it asked.
        await recordDestinationSnapshot(
          toStorageHash,
          { contract: emittedContractJson, renderContractDts: renderDestinationDeclarations },
          true,
        );
      }
      const result: MigrationPlanResult = {
        ok: true,
        noOp: true,
        from: fromHash,
        to: toStorageHash,
        operations: [],
        emittedExtensionDirs,
        ...(warnings.length > 0 ? { warnings } : {}),
        ...(plannerWarnings.length > 0 ? { plannerWarnings } : {}),
        appliedStatements: [...deltaLeg.appliedStatements, ...deletes],
        temporaryValues: deltaLeg.temporaryValues,
        changedStorageEntities: [],
        summary:
          statements.length === 0
            ? 'No changes detected between contracts'
            : 'No changes to plan: the statements need no operations',
        timings: { total: Date.now() - startTime },
      };
      return ok(result);
    }

    await writePlannedMigrationPackage(packageDir, fromHash, toStorageHash, timestamp, deltaLeg);
    await writeDestinationSnapshot(toStorageHash);

    if (deltaLeg.hasPlaceholders) {
      const dir = relative(cwd, packageDir);
      const result: MigrationPlanResult = {
        ok: true,
        noOp: false,
        from: fromHash,
        to: toStorageHash,
        dir,
        operations: deltaLeg.listedOps,
        emittedExtensionDirs,
        ...(warnings.length > 0 ? { warnings } : {}),
        ...(plannerWarnings.length > 0 ? { plannerWarnings } : {}),
        pendingPlaceholders: true,
        placeholderDirs: [relative(cwd, packageDir)],
        ...(fromDefaulted ? { fromDefaulted } : {}),
        appliedStatements: [...deltaLeg.appliedStatements, ...deletes],
        temporaryValues: deltaLeg.temporaryValues,
        changedStorageEntities: changedStorageEntities(fromContract, toContract),
        summary: placeholderSummary('migration', [packageDir], invocationOf(options)),
        timings: { total: Date.now() - startTime },
      };
      return ok(result);
    }

    const plannedOps = deltaLeg.plannedOps;
    const preview = hasOperationPreview(familyInstance)
      ? familyInstance.toOperationPreview(plannedOps)
      : undefined;
    const result: MigrationPlanResult = {
      ok: true,
      noOp: false,
      from: fromHash,
      to: toStorageHash,
      dir: relative(cwd, packageDir),
      operations: plannedOps.map((op) => ({
        id: op.id,
        label: op.label,
        operationClass: op.operationClass,
      })),
      emittedExtensionDirs,
      ...(preview !== undefined ? { preview } : {}),
      ...(fromDefaulted ? { fromDefaulted } : {}),
      ...(warnings.length > 0 ? { warnings } : {}),
      ...(plannerWarnings.length > 0 ? { plannerWarnings } : {}),
      appliedStatements: [...deltaLeg.appliedStatements, ...deletes],
      temporaryValues: deltaLeg.temporaryValues,
      ...withNoOperationsReport(
        buildPlanSummary(plannedOps.length, emittedExtensionDirs.length),
        plannedOps.length === 0,
        fromContract,
        toContract,
      ),
      timings: { total: Date.now() - startTime },
    };
    return ok(result);
  } catch (error) {
    return notOk(
      errorFromCaught(error, (message) => `Unexpected error during migration plan: ${message}`),
    );
  }
}

/**
 * The route the question gives between two contracts of the same storage, where `--delete` is not
 * offered: no migration reaches a database already at that storage. The user changes the data by
 * hand in each database at the storage first. With the data gone, the rename the question offers
 * records the same contract as the delete would, so answering it records the answer for every
 * database at the storage with no database at all, which a project whose databases refuse
 * `db update` needs; `db update --delete` against any one of them does the same. A field records
 * the values set by hand with the rename alone, since its `--delete` would drop them.
 */
function sameStorageDelete(invocation: CliInvocation): DeleteUnavailable {
  const dbUpdate = (verb: 'rename' | 'delete', text: string) =>
    `\`${cliCommand(invocation, 'db update', [statementFlag({ verb, text })])}\``;
  const anyDatabase =
    'against any one database at this storage whose change policy lets db update change it';
  const records =
    'records the answer for every database at this storage, so db update asks none of them again';
  return ({ kind, described, text, rename, stored }) => {
    const unavailable =
      'The origin and destination contracts have the same storage, so --delete is not offered: no migration can delete the data, since a database already at this storage runs no migration to reach it. To keep the data, pass the rename.';
    const recordGone = (once: string, deletesNothing: string) =>
      `${once}, --rename records the same contract as --delete, so answer this question with \`--rename ${rename}\`, which needs no database, or run ${dbUpdate('delete', text)} ${anyDatabase}: ${deletesNothing}. Either ${records}.`;
    switch (kind) {
      case 'field':
      case 'valueObjectField':
        return `${unavailable} To give the new field values of its own instead, first change the values of ${described} to what the new field should hold, by hand in each database at this storage. Then answer this question with \`--rename ${rename}\`, which needs no database, or run ${dbUpdate('rename', rename)} ${anyDatabase}: it changes nothing there. Either ${records}.`;
      case 'enumValue': {
        const value = stored?.value ?? `the value of ${described}`;
        const notTheNewMember =
          stored?.alsoStoredBy === undefined
            ? ''
            : ` Do not change it to the value of enum value "${stored.alsoStoredBy}": that member stores ${value} too, so nothing would change.`;
        return `${unavailable} To let it go, first change each stored ${value} to the value of another member of the enum, or to no value where the field is optional, by hand in each database at this storage.${notTheNewMember} ${recordGone(`Once no row holds ${value}`, 'it changes nothing there')}`;
      }
      case 'model':
        return `${unavailable} To let it go, first delete the rows of ${described} by hand in each database at this storage. ${recordGone('Once the rows are gone', 'it deletes nothing there')}`;
      case 'storage':
        throw new InvariantError(
          `Unreachable: data no model stores is never renamed, so its question has no answer to route: ${described}`,
        );
      default: {
        const later: FutureCase = kind;
        throw new InvariantError(`The planner gave a subject of the kind "${later}".`);
      }
    }
  };
}

/**
 * The refusal of a plan between two contracts of the same storage that changes data with no
 * question the command can ask, or that has operations left once the questions are answered. No
 * known contract reaches it: it is a defensive check, so that such a plan is refused with a route
 * rather than written as a migration `db migrate` refuses. The route is `sameStorageDelete`'s: the
 * change by hand in each database, then `db update` once to record it.
 */
function sameStorageRefusal(
  leg: Pick<PlannerSuccess, 'dataLoss' | 'plannedOps'>,
  origin: ContractWithDomain,
  destination: ContractWithDomain,
  statements: readonly StatementText[],
  invocation: CliInvocation,
): CliStructuredError {
  const names = [
    ...new Map(
      leg.dataLoss.map(({ subject }) => {
        const { kind } = subject;
        if (!isKnownKind(kind)) {
          throw new InvariantError(`The planner gave a subject of the kind "${kind}".`);
        }
        const text = subjectText(subject, { origin, destination, statements });
        return [text, { kind, text }] as const;
      }),
    ).values(),
  ];
  const removed = names.map(({ kind, text }) => `${ENTITY_WORDS[kind]} "${text}"`);
  const flags = [
    ...statements.map(statementFlag),
    ...names.map(({ text }) => statementFlag({ verb: 'delete', text })),
  ];
  const labels = labelsText(leg.plannedOps.map(({ label }) => label));
  const byHand =
    removed.length === 0
      ? 'First make the change these operations make by hand in each database at this storage.'
      : `First delete or change the data of ${andList(removed)} by hand in each database at this storage, so none of it is left.`;
  return errorMigrationPlanningFailed({
    conflicts: [
      {
        kind: 'unsupportedOperation',
        summary: `Cannot write a migration for ${labels.charAt(0).toLowerCase()}${labels.slice(1)}: the origin and destination contracts have the same storage`,
        why: `A migration leads from one storage to another, and db migrate refuses one that starts and ends at the same storage; a database already at this storage would run none. ${byHand} Then run \`${cliCommand(invocation, 'db update', flags)}\` against one of them: it runs these operations there and records the change for every database at this storage, so db update asks none of them again.`,
      },
    ],
  });
}

/**
 * The summary of a written migration and, when it has no operations, the storage entities that
 * changed, with a sentence added to the summary that says the database needs no operation for them.
 */
function withNoOperationsReport(
  summary: string,
  hasNoOperations: boolean,
  fromContract: Contract | null,
  toContract: Contract,
): Pick<MigrationPlanResult, 'changedStorageEntities' | 'summary'> {
  const reported = { changedStorageEntities: changedStorageEntities(fromContract, toContract) };
  if (!hasNoOperations) return { ...reported, summary };
  return {
    ...reported,
    summary: `${summary}. The storage the contract describes changed, but the database needs no operation for it, so the migration has none. ${whatChangedSentence(fromContract, toContract)}`,
  };
}

/**
 * Compose the success-line summary so the cross-space side effect
 * (extension-space migration packages materialised on disk during
 * this `plan` run) is visible in the top line — not just in the
 * step log above it.
 *
 * Example outputs:
 *   - `Planned 3 operation(s)` (app-space-only project)
 *   - `Planned 3 operation(s); materialised 1 extension-space migration` (one extension)
 *   - `Planned 3 operation(s); materialised 2 extension-space migrations` (two extensions)
 *
 * Locks AC3 at the summary-line level: a reader of the success line
 * can tell that something happened beyond the app space.
 */
function buildPlanSummary(plannedOpsCount: number, emittedExtensionDirsCount: number): string {
  const base = `Planned ${plannedOpsCount} operation(s)`;
  if (emittedExtensionDirsCount === 0) return base;
  const noun =
    emittedExtensionDirsCount === 1 ? 'extension-space migration' : 'extension-space migrations';
  return `${base}; materialised ${emittedExtensionDirsCount} ${noun}`;
}

function buildAutoBaselinePlanSummary(
  baselineOpsCount: number,
  deltaOpsCount: number,
  emittedExtensionDirsCount: number,
): string {
  const base = `Planned baseline (${baselineOpsCount} operation(s)) + ${deltaOpsCount} operation(s)`;
  if (emittedExtensionDirsCount === 0) return base;
  const noun =
    emittedExtensionDirsCount === 1 ? 'extension-space migration' : 'extension-space migrations';
  return `${base}; materialised ${emittedExtensionDirsCount} ${noun}`;
}
