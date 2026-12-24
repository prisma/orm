import type {
  ContractSourceDiagnostic,
  ContractSourceDiagnostics,
  ContractSourceProvider,
  PrismaConfig,
} from '@internal/config/config-types';
import type {
  Contract,
  ContractSignatureRecord,
  LedgerEntryRecord,
} from '@internal/contract/types';
import type { AuthoringPslBlockDescriptorNamespace } from '@internal/framework-components/authoring';
import type {
  ControlAdapterDescriptor,
  ControlDriverConnectOptions,
  ControlDriverDescriptor,
  ControlExtensionDescriptor,
  ControlFamilyDescriptor,
  ControlTargetDescriptor,
  CoreSchemaView,
  DatabaseConfigRecord,
  DatabasePolicyDifference,
  FailedCast,
  FailedConversion,
  FailedTypeChange,
  KeepDataEdit,
  LeftoverSignature,
  LeftoverSignatureNotRemoved,
  MigrationAccessChange,
  MigrationDataLoss,
  MigrationOperationSubject,
  MigrationPlanNamespaces,
  MigrationPlannerConflict,
  MigrationPlanOperation,
  MigrationPlanSubjects,
  OperationPreview,
  PslContractInferOptions,
  RowsFailingCheck,
  VerifyDatabaseResult,
  VerifyDatabaseSchemaResult,
} from '@internal/framework-components/control';
import type { PslDocumentAst } from '@internal/framework-components/psl-ast';
import type { AggregateMigrationEdgeRef } from '@internal/migration-tools/aggregate';
import type { NamedRef } from '@internal/migration-tools/refs';
import type { InstalledContractSpaceApplied } from '@internal/migration-tools/spaces';
import type { Result } from '@internal/utils/result';
import type { Diagnostic } from '@internal/utils/structured-error';
import type { NonExhaustive } from '@internal/utils/types';
import type { CliStructuredError } from '../utils/cli-errors';
import type { DataProtectionKey } from '../utils/policy-settings';
import type { CliInvocation } from '../utils/printed-command';
import type { ChangedStorageEntity } from './operations/changed-storage-entities';
import type { ExecuteDbSignResult } from './operations/db-sign';
import type { ExecuteDbVerifyResult } from './operations/db-verify';
import type { MigrationPlanArguments } from './operations/plan-arguments';
import type { RenderContractDtsOptions, RenderContractDtsResult } from './render-contract-dts';
import type { AnswerPlanQuestions } from './statements/plan-questions';
import type { AppliedStatementReport } from './statements/report-applied-statements';
import type { StatementText } from './statements/statement-text';
import type { TemporaryValueReport } from './statements/temporary-values';

// ============================================================================
// Client Options
// ============================================================================

/**
 * Options for creating a control client.
 *
 * Note: This is NOT the same as CLI config. There's no `contract` field,
 * no file paths. The client is config-agnostic.
 *
 * The descriptor types use permissive `any` because family-specific descriptors
 * (e.g., SqlFamilyDescriptor) have more specific `create` method signatures that
 * are not compatible with the base ControlFamilyDescriptor type due to TypeScript
 * variance rules. The client implementation casts these internally.
 */
export interface ControlClientOptions {
  // biome-ignore lint/suspicious/noExplicitAny: required for contravariance - SqlFamilyDescriptor.create has specific parameter types
  readonly family: ControlFamilyDescriptor<any, any>;
  // biome-ignore lint/suspicious/noExplicitAny: required for contravariance - SqlControlTargetDescriptor extends with additional methods
  readonly target: ControlTargetDescriptor<any, any, any>;
  // biome-ignore lint/suspicious/noExplicitAny: required for contravariance in adapter.create()
  readonly adapter: ControlAdapterDescriptor<any, any, any>;
  /** Optional - control client can be created without driver for offline operations */
  // biome-ignore lint/suspicious/noExplicitAny: required for contravariance in driver.create()
  readonly driver?: ControlDriverDescriptor<any, any, any, any>;
  // biome-ignore lint/suspicious/noExplicitAny: required for contravariance in extension.create()
  readonly extensions?: ReadonlyArray<ControlExtensionDescriptor<any, any, any>>;
  /**
   * Optional default connection for auto-connect.
   * When provided, operations will auto-connect if not already connected.
   * The type is driver-specific (e.g., string URL for Postgres).
   */
  readonly connection?: unknown;
}

/**
 * Builds a {@link ControlClient} from descriptors. Commands take this as a
 * dependency so tests can hand them a double instead of the real client.
 */
export type CreateControlClient = (options: ControlClientOptions) => ControlClient;

// ============================================================================
// Progress Events
// ============================================================================

/**
 * Action names for control-api operations that can emit progress events.
 */
export type ControlActionName = NonExhaustive<
  | 'dbInit'
  | 'dbUpdate'
  | 'dbVerify'
  | 'dbSign'
  | 'migrate'
  | 'verify'
  | 'schemaVerify'
  | 'introspect'
  | 'emit'
>;

/**
 * Progress event emitted during control-api operation execution.
 *
 * Events model operation progress using a span-based model:
 * - `spanStart`: Begin a timed segment (supports nesting via parentSpanId)
 * - `spanEnd`: Complete a timed segment
 *
 * All operation-specific progress (e.g., per-migration-operation) is modeled
 * as nested spans rather than special event types.
 *
 * Events are delivered via an optional `onProgress` callback to avoid polluting
 * return types. If the callback is absent, operations emit no events (zero overhead).
 */
export type ControlProgressEvent = NonExhaustive<
  | {
      readonly action: ControlActionName;
      readonly kind: 'spanStart';
      readonly spanId: string;
      readonly parentSpanId?: string;
      readonly label: string;
    }
  | {
      readonly action: ControlActionName;
      readonly kind: 'spanEnd';
      readonly spanId: string;
      readonly outcome: NonExhaustive<'ok' | 'skipped' | 'error'>;
    },
  'kind'
>;

/**
 * Callback function for receiving progress events during control-api operations.
 *
 * @param event - The progress event emitted by the operation
 */
export type OnControlProgress = (event: ControlProgressEvent) => void;

// ============================================================================
// Operation Options
// ============================================================================

/**
 * Options for the verify operation.
 */
export interface VerifyOptions {
  /** Contract or unvalidated JSON - validated at runtime via familyInstance.deserializeContract() */
  readonly contract: unknown;
  /**
   * Database connection. If provided, verify will connect before executing.
   * If omitted, the client must already be connected.
   * The type is driver-specific (e.g., string URL for Postgres).
   */
  readonly connection?: unknown;
  /** Optional progress callback for observing operation progress */
  readonly onProgress?: OnControlProgress;
}

/**
 * Options for the schemaVerify operation.
 */
export interface SchemaVerifyOptions {
  /** Contract or unvalidated JSON - validated at runtime via familyInstance.deserializeContract() */
  readonly contract: unknown;
  /**
   * Whether to use strict mode for schema verification.
   * In strict mode, extra tables/columns are reported as issues.
   * Default: false (tolerant mode - allows superset)
   */
  readonly strict?: boolean;
  /**
   * Database connection. If provided, schemaVerify will connect before executing.
   * If omitted, the client must already be connected.
   * The type is driver-specific (e.g., string URL for Postgres).
   */
  readonly connection?: unknown;
  /** Optional progress callback for observing operation progress */
  readonly onProgress?: OnControlProgress;
}

/** Receives the warnings the planner raised about a run's plan without refusing it. */
export interface PlannerWarningsListener {
  /** Called once per run, after planning, when the planner raised warnings, whether the apply then succeeds or fails. */
  readonly onPlannerWarnings?: (warnings: readonly MigrationPlannerConflict[]) => void;
}

/** Learns when a command brought the Prisma contract space up to date before doing anything else. */
export interface PrismaContractSpaceListener {
  /** Called when the command applied the Prisma contract space's migrations; not called when the space was already up to date. */
  readonly onPrismaContractSpaceApplied?: (applied: InstalledContractSpaceApplied) => void;
}

/** A migration a run applies whose contract snapshot is present but cannot be read, and why. */
export interface UnrecordedSnapshot {
  readonly spaceId: string;
  readonly dirName: string;
  readonly path: string;
  readonly reason: string;
}

/** Receives the migrations a run is about to apply without recording their contract. */
export interface UnrecordedSnapshotListener {
  /** Called before a run that stores contracts applies any of the project's migrations, though it may already have brought the Prisma contract space up to date, once for each migration it applies whose contract snapshot is present but malformed (not JSON, the JSON `null`, or content that does not match its hash): the database records no contract for that migration. Not called when the run stores no contracts, under `ledgerContracts: false` or where the family keeps no contract store; under `ledgerContracts: true` such a migration stops the run instead. After a successful `migrate`, the result's `diagnostics` hold them too, so print one of the two. */
  readonly onUnrecordedSnapshot?: (unrecorded: UnrecordedSnapshot) => void;
}

/** What {@link ControlClient.readContract} found. */
export type ReadContractResult =
  | { readonly kind: 'unsupported' }
  | { readonly kind: 'missing' }
  | { readonly kind: 'found'; readonly contractJson: unknown };

/** Whether a run stores each migration's destination contract in the database. */
export interface ContractStoringOption {
  /**
   * Whether the run stores each migration's destination contract in the database's contract store, as `db.ledgerContracts` in `prisma.config.ts` says. Unset, contracts are stored where the family keeps a contract store. `false`: none are stored. `true`: every one is stored, and the run refuses with `MIGRATION.CONTRACT_STORE_UNSUPPORTED` before it changes the database where the family keeps none, and with `MIGRATION.CONTRACT_STORE_SNAPSHOT_UNAVAILABLE` before it applies any of the project's migrations, though it may already have brought the Prisma contract space up to date, when a migration's contract snapshot is missing or malformed. The Prisma contract space's own migrations never store a contract.
   */
  readonly ledgerContracts?: boolean;
}

/**
 * Options for the dbInit operation.
 */
export interface DbInitOptions
  extends PlannerWarningsListener,
    PrismaContractSpaceListener,
    UnrecordedSnapshotListener,
    ContractStoringOption {
  /** The command line the advice of a failure repeats: its directory, `--config` and whether `--db` was given. */
  readonly invocation: CliInvocation;
  /** Contract or unvalidated JSON - validated at runtime via familyInstance.deserializeContract() */
  readonly contract: unknown;
  /**
   * Mode for the dbInit operation.
   * - 'plan': Returns planned operations without applying
   * - 'apply': Applies operations and writes signature
   */
  readonly mode: 'plan' | 'apply';
  /**
   * Database connection. If provided, dbInit will connect before executing.
   * If omitted, the client must already be connected.
   * The type is driver-specific (e.g., string URL for Postgres).
   */
  readonly connection?: unknown;
  /**
   * On-disk migrations directory. Always required — every `db init`
   * routes through the per-space flow, which reads on-disk
   * `refs/head.json` and extension destination contracts from this
   * root.
   */
  readonly migrationsDir: string;
  /** Optional progress callback for observing operation progress */
  readonly onProgress?: OnControlProgress;
}

/** A stored file a run could not read and went on without, and why. */
export interface UnreadableStoredFile {
  readonly path: string;
  readonly reason: string;
}

/**
 * Options for the dbUpdate operation.
 */
export interface DbUpdateOptions
  extends PlannerWarningsListener,
    PrismaContractSpaceListener,
    UnrecordedSnapshotListener,
    ContractStoringOption {
  /** Called when the contract snapshot the database's signature names cannot be read: the run plans on without the contract the database is at. */
  readonly onUnreadableOrigin?: (unreadable: UnreadableStoredFile) => void;
  /** The command line the advice of a failure repeats: its directory, `--config` and whether `--db` was given. */
  readonly invocation: CliInvocation;
  /** Contract or unvalidated JSON - validated at runtime via familyInstance.deserializeContract() */
  readonly contract: unknown;
  /**
   * Mode for the dbUpdate operation.
   * - 'plan': Returns planned operations without applying
   * - 'apply': Applies operations and writes signature/ledger
   */
  readonly mode: 'plan' | 'apply';
  /**
   * Database connection. If provided, dbUpdate will connect before executing.
   * If omitted, the client must already be connected.
   * The type is driver-specific (e.g., string URL for Postgres).
   */
  readonly connection?: unknown;
  /** Consents to every operation that would lose data, without asking. */
  readonly acceptDataLoss?: boolean;
  /** Consents to every operation that would change who can read or write data, without asking. */
  readonly acceptAccessChanges?: boolean;
  /**
   * The ref `--to` named, whose declared policies the run checks and, with consent, records. The
   * database moves to `contract`, so the ref's hash must be that contract's storage hash.
   */
  readonly ref?: NamedRef;
  /** Consents to writing the ref's declared policies into the database when they differ from those in force. */
  readonly permitPolicyChange?: boolean;
  /**
   * The storage hash of the emitted contract, the one at the config's contract path that
   * `migration new` writes to. It differs from `contract` when `ref` names another contract. When
   * absent, failure advice takes `contract` as the emitted one without `ref`, and as unknown with it.
   */
  readonly emittedContractHash?: string;
  /**
   * On-disk migrations directory. Always required — every `db update`
   * routes through the per-space flow, which reads on-disk
   * `refs/head.json` and extension destination contracts from this
   * root.
   */
  readonly migrationsDir: string;
  /**
   * The statements as the user wrote them, in the order given. A `rename`
   * resolves against the contract the database signature names, read from the
   * snapshot store, and the destination contract; a `delete` or `allow`
   * answers the question about the subject it names.
   */
  readonly statements?: readonly StatementText[];
  /**
   * Asks, before an apply, what each operation that would lose data means and
   * whether each that would change who can read or write data may run, for the
   * questions no statement answered. The `db update` command asks through its
   * prompt.
   */
  readonly answerQuestions: AnswerPlanQuestions;
  /** Optional progress callback for observing operation progress */
  readonly onProgress?: OnControlProgress;
}

/**
 * The verification lanes the client offers: `full` runs the signature check and
 * the schema check, `signature-only` maps to `skipSchema: true`, and
 * `schema-only` runs {@link ControlClient.dbVerify} with `skipSignature: true`.
 */
export type DbVerifyMode = 'full' | 'signature-only' | 'schema-only';

/**
 * Options for the dbVerify operation.
 *
 * Drives the loader → aggregate-verifier pipeline. `strict` maps to
 * `verifyMigration({ mode: 'strict' | 'lenient' })`; `skipSchema`
 * mirrors the `--signature-only` CLI flag and short-circuits the schema
 * portion of the verifier.
 */
export interface DbVerifyOptions {
  /**
   * Already-deserialized contract. Callers cross the family
   * `deserializeContract` seam at the read site (TML-2536) and pass the
   * hydrated value through unchanged; this op no longer re-runs the
   * SerializerBase pipeline.
   */
  readonly contract: Contract;
  readonly migrationsDir: string;
  readonly strict: boolean;
  readonly skipSchema: boolean;
  readonly skipSignature: boolean;
  readonly connection?: unknown;
  /** The command line the advice of a signature mismatch repeats: its `--config` and `--db`. */
  readonly invocation?: CliInvocation;
  readonly onProgress?: OnControlProgress;
}

/**
 * Options for the dbSign operation.
 */
export interface DbSignOptions extends PrismaContractSpaceListener {
  /** The app space's contract, already deserialized through the family seam. */
  readonly contract: Contract;
  /** The command line the advice of a refusal repeats: its directory, `--config` and whether `--db` was given. */
  readonly invocation: CliInvocation;
  readonly migrationsDir: string;
  readonly connection?: unknown;
  /** Sign even when the database's change policy permits only migrations. Every other check still applies, and the recorded policies are kept. */
  readonly force?: boolean;
  readonly onProgress?: OnControlProgress;
}

/**
 * Options for the introspect operation.
 */
export interface IntrospectOptions {
  /**
   * Optional schema name to introspect.
   */
  readonly schema?: string;
  /**
   * Database connection. If provided, introspect will connect before executing.
   * If omitted, the client must already be connected.
   * The type is driver-specific (e.g., string URL for Postgres).
   */
  readonly connection?: unknown;
  /** Optional progress callback for observing operation progress */
  readonly onProgress?: OnControlProgress;
}

/**
 * Contract configuration for emit operation.
 */
export interface EmitContractConfig {
  /**
   * Contract source provider.
   */
  readonly source: ContractSourceProvider;
  /**
   * Output path for contract.json.
   * The .d.ts types file will be colocated (e.g., contract.json → contract.d.ts).
   */
  readonly output: string;
  /** The module the generated `contract.d.ts` imports the framework and family contract types from. */
  readonly typesModule: string;
}

/**
 * Options for the emit operation.
 */
export interface EmitOptions {
  /**
   * Contract configuration containing source, output, and types paths.
   */
  readonly contractConfig: EmitContractConfig;
  /** Optional progress callback for observing operation progress */
  readonly onProgress?: OnControlProgress;
}

// ============================================================================
// Result Types
// ============================================================================

/**
 * Per-space breakdown of an aggregate plan / apply.
 *
 * Surfaces the canonical schedule shape — extensions alphabetically,
 * then app — together with the operations attributed to each space and,
 * when the run was applied, the resulting per-space signature hash.
 *
 * Every space involved in a run is observable in the success summary,
 * including its post-apply signature — the per-space signature is visible
 * to the user instead of being collapsed into a single ambiguous
 * top-level hash.
 */
export interface PerSpaceExecutionEntry {
  readonly spaceId: string;
  /** `'app'` for the application's contract space; `'extension'` for any extension space. */
  readonly kind: NonExhaustive<'app' | 'extension'>;
  /**
   * Operations attributed to this space (display ops). In `mode: 'plan'`
   * this is the planned set; in `mode: 'apply'` it is the same set
   * (every op was executed in order, the runner does not skip).
   */
  readonly operations: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly operationClass: string;
  }>;
  /**
   * Post-apply signature hash for this space. Present only when the run
   * was applied (i.e. `mode: 'apply'` and the runner returned ok).
   * Equals the per-space plan's `destination.storageHash`.
   */
  readonly signature?: {
    readonly storageHash: string;
  };
}

/** A leftover signature a command was to remove and did not: why, and what to run next. */
export interface SignatureNotRemovedReport extends LeftoverSignatureNotRemoved {
  /** `db-sign` when the write that ran never removes such signatures, so \`db sign\` is what removes it; `db-verify` when it may be gone or changed, so \`db verify\` tells whether it is still there. */
  readonly next: NonExhaustive<'db-sign' | 'db-verify'>;
}

/**
 * Successful dbInit result.
 */
export interface DbInitSuccess {
  readonly mode: NonExhaustive<'plan' | 'apply'>;
  readonly plan: {
    readonly operations: ReadonlyArray<{
      readonly id: string;
      readonly label: string;
      readonly operationClass: string;
    }>;
    /**
     * Family-agnostic textual preview of the planned operations, e.g.
     * `language: 'sql'` for SQL families and `language: 'mongodb-shell'`
     * for the Mongo family. Replaces the previous `sql?: readonly string[]`
     * field; consumers that previously read `plan.sql` should read
     * `plan.preview?.statements.map((s) => s.text)`.
     */
    readonly preview?: OperationPreview;
  };
  readonly destination: {
    readonly storageHash: string;
    readonly profileHash?: string;
  };
  readonly execution?: {
    readonly operationsPlanned: number;
    readonly operationsExecuted: number;
  };
  readonly signature?: {
    readonly storageHash: string;
    readonly profileHash?: string;
  };
  /**
   * Per-space breakdown in canonical schedule order (extensions
   * alphabetically, then app). Present whenever the aggregate flow
   * produced one — both `mode: 'plan'` and `mode: 'apply'`.
   *
   * See {@link PerSpaceExecutionEntry}.
   */
  readonly perSpace?: ReadonlyArray<PerSpaceExecutionEntry>;
  /** `mode: 'apply'` only: the signatures of spaces the project no longer has that the run removed. Present only when it removed some. */
  readonly removedSignatures?: readonly LeftoverSignature[];
  /** `mode: 'apply'` only: such signatures the run was to remove and did not; the next command that writes signatures removes them. Present only when there are some. */
  readonly signaturesNotRemoved?: readonly SignatureNotRemovedReport[];
  /** `mode: 'plan'` only: the signatures of spaces the project no longer has that an apply would remove. Present only when there are some. */
  readonly signaturesToRemove?: readonly LeftoverSignature[];
  readonly summary: string;
}

/** The result of `db init`: a failure is the structured error the command reports. */
export type DbInitResult = Result<DbInitSuccess, CliStructuredError>;

/** An operation an apply asks about, with its subject written as the question writes it: `User.nickname`. */
export interface AskedSubject extends MigrationOperationSubject {
  readonly text: string;
  /** The subject's namespace when the destination removed it: a `--delete` of it answers the question. */
  readonly removedNamespace?: string;
}

/** An operation an apply asks about because it loses its subject's data. */
export interface AskedDataLoss extends AskedSubject, MigrationDataLoss {}

/** An operation an apply asks about because it changes who can read or write its subject's data. */
export interface AskedAccessChange extends AskedSubject, MigrationAccessChange {}

/**
 * Successful dbUpdate result.
 */
export interface DbUpdateSuccess
  extends MigrationPlanSubjects<AskedDataLoss, AskedAccessChange, TemporaryValueReport> {
  readonly mode: NonExhaustive<'plan' | 'apply'>;
  /** The namespaces the application space's plan removes and adds, when its planner reports them. */
  readonly namespaces?: MigrationPlanNamespaces;
  readonly plan: {
    readonly operations: ReadonlyArray<{
      readonly id: string;
      readonly label: string;
      readonly operationClass: string;
    }>;
    /**
     * Family-agnostic textual preview of the planned operations, e.g.
     * `language: 'sql'` for SQL families and `language: 'mongodb-shell'`
     * for the Mongo family. Replaces the previous `sql?: readonly string[]`
     * field; consumers that previously read `plan.sql` should read
     * `plan.preview?.statements.map((s) => s.text)`.
     */
    readonly preview?: OperationPreview;
  };
  readonly destination: {
    readonly storageHash: string;
    readonly profileHash?: string;
  };
  readonly execution?: {
    readonly operationsPlanned: number;
    readonly operationsExecuted: number;
  };
  readonly signature?: {
    readonly storageHash: string;
    readonly profileHash?: string;
  };
  /**
   * Per-space breakdown in canonical schedule order (extensions
   * alphabetically, then app). See {@link PerSpaceExecutionEntry}.
   */
  readonly perSpace?: ReadonlyArray<PerSpaceExecutionEntry>;
  /** The statements the application space's plan applied, in order; empty when none were given. */
  readonly appliedStatements: readonly AppliedStatementReport[];
  /**
   * The storage hash of the contract the database was at before the run, when a migration records
   * it.
   *
   * @deprecated Use `migrationPlan.from`, which says what `migration plan --from` takes in every
   * case this field leaves out.
   */
  readonly databaseStorageHash?: string;
  /**
   * The `--from` and `--to` of a `migration plan` that takes this database, as it was before the
   * run, where the run went. Each is a contract reference, the default, or why no `migration plan`
   * can start or end there; `--from` can also be a choice for the user. Its `migrationsToTarget`
   * exists for the CLI's own advice only, and its shape may change in any release without notice.
   */
  readonly migrationPlan?: MigrationPlanArguments;
  /** The storage entities that changed, when the run signed the database with a changed contract and ran no operation. */
  readonly changedStorageEntities?: readonly ChangedStorageEntity[];
  readonly summary: string;
  /** The settings the run recorded as the database's policies, with the values they replaced. Present only when it recorded some. */
  readonly databasePoliciesUpdated?: readonly DatabasePolicyDifference[];
  /** The data protection settings at their `permitted` level, so an apply asks nothing about the operations they cover. Present only when some are. */
  readonly permitted?: readonly DataProtectionKey[];
  /** `mode: 'apply'` only: the signatures of spaces the project no longer has that the run removed. Present only when it removed some. */
  readonly removedSignatures?: readonly LeftoverSignature[];
  /** `mode: 'apply'` only: such signatures the run was to remove and did not; the next command that writes signatures removes them. Present only when there are some. */
  readonly signaturesNotRemoved?: readonly SignatureNotRemovedReport[];
  /** `mode: 'plan'` only: the signatures of spaces the project no longer has that an apply would remove. Present only when there are some. */
  readonly signaturesToRemove?: readonly LeftoverSignature[];
}

/**
 * A type change that failed, as the advice for it names it: the field as a `convert` statement
 * names it, who converted its values, and why it failed (see {@link FailedTypeChange}).
 */
export type FailedTypeChangeReport = NonExhaustive<
  | (Pick<FailedCast, 'by' | 'reason'> & { readonly field: string })
  | (Pick<FailedConversion, 'by' | 'reason'> & { readonly field: string }),
  'by'
>;

/** A check that failed before its operation ran. */
export interface FailedPrecheckReport {
  readonly operationId: string;
  /** The check, as the operation describes it. */
  readonly description: string;
  /**
   * Whether the failing space's plan starts from the contract its signature names. True only for `db migrate` on a database with a signature; the plans of `db init` and `db update` assert no origin, so it is false for them whatever the database holds.
   */
  readonly planStartsFromSignature: boolean;
}

/** What a runner failure's advice names, in the words the advice uses. Only the CLI knows these. */
export interface RunnerFailureFacts {
  /** The type change whose cast failed. */
  readonly failedTypeChange?: FailedTypeChangeReport;
  /** The fields that were to become required while rows had no value for them; the failed one first. */
  readonly rowsWithoutValue?: readonly RowsWithoutValueReport[];
  /** The check that failed before its operation ran. */
  readonly failedPrecheck?: FailedPrecheckReport;
  /** The data that still holds stored enum values whose removal its storage cannot take; the failed one first. */
  readonly rowsHoldingValue?: readonly RowsHoldingValueReport[];
  /** The existing rows that a check the failed operation adds refuses. */
  readonly rowsFailingCheck?: RowsFailingCheckReport;
  /** The written migration of the failed operation, when the runner named the operation, or the last one applied when the schema check after apply failed. */
  readonly failedMigration?: { readonly spaceId: string; readonly edge: AggregateMigrationEdgeRef };
  /** The command brought the Prisma contract space up to date before the apply, so the apply's failure did not leave the database as it was. */
  readonly prismaContractSpaceApplied?: true;
}

/** The existing rows that a check the failed operation adds refuses, as the advice names them. */
export type RowsFailingCheckReport = Omit<RowsFailingCheck, 'operationIndex'>;

/** The data that still holds the stored value of an enum value the plan removes from storage that cannot do without it. */
export interface RowsHoldingValueReport {
  /** The enum value, as a statement names it, such as `Status.ARCHIVED`. */
  readonly enumValue: string;
  /** The enum, as a statement names it, such as `Status`. */
  readonly enumName: string;
  /** The stored value, as the database stores it. */
  readonly value: string | number;
  /** How many rows hold it. */
  readonly rows: number;
  /** The edit to the migration.ts that keeps the data, when the target gives one. */
  readonly keepDataEdit?: KeepDataEdit;
}

/** A field that was to become required while rows had no value for it, as the advice names it. */
export interface RowsWithoutValueReport {
  /** The field, as a `backfill` statement names it, when the contract names one. */
  readonly field: string | undefined;
  /**
   * `nullValues`: rows hold no value for the field. `newField`: the field is new, and can be added only where there are no
   * rows. `backfillMissedRows`: the migration's backfill step for the field left rows without a value.
   */
  readonly reason: NonExhaustive<'nullValues' | 'newField' | 'backfillMissedRows'>;
  /** How many rows have no value. */
  readonly rows: number;
  /** Whether the field is its model's discriminator, which the contract cannot make optional. */
  readonly discriminator: boolean;
  /** Whether the target's `dataTransform` takes an `invariantId`; where it does not, the id goes on the operation it returns. */
  readonly dataTransformTakesInvariant?: true;
}

/** The result of `db update`: a failure is the structured error the command reports. */
export type DbUpdateResult = Result<DbUpdateSuccess, CliStructuredError>;

/**
 * Successful emit result.
 * Contains the hashes and paths of emitted files.
 */
export interface EmitSuccess {
  /** Storage hash of the emitted contract */
  readonly storageHash: string;
  /** Execution hash of the emitted contract (if execution section exists) */
  readonly executionHash?: string;
  /** Profile hash of the emitted contract (target-specific) */
  readonly profileHash: string;
  /** The emitted contract as JSON string */
  readonly contractJson: string;
  /** The emitted contract TypeScript declarations */
  readonly contractDts: string;
  /** Warnings the contract source reported while producing the contract. Undefined when there were none. */
  readonly sourceWarnings?: readonly ContractSourceDiagnostic[];
}

/**
 * Failure codes for emit operation.
 */
export type EmitFailureCode = NonExhaustive<
  'CONTRACT_SOURCE_INVALID' | 'CONTRACT_VALIDATION_FAILED' | 'EMIT_FAILED'
>;

/**
 * Failure details for emit operation.
 */
export interface EmitFailure {
  readonly code: EmitFailureCode;
  readonly summary: string;
  readonly why: string | undefined;
  /** For `CONTRACT_SOURCE_INVALID` from a structured error the source threw, such as `CONTRACT.DEFAULT_INVALID` from a TypeScript builder, `meta` holds that error's `code` and its own `meta`, `reason` included. */
  readonly meta: Record<string, unknown> | undefined;
  readonly diagnostics?: ContractSourceDiagnostics;
  /** Warnings the contract source reported before the emit failed. Undefined when there were none. */
  readonly sourceWarnings?: readonly ContractSourceDiagnostic[];
}

/**
 * Result type for emit operation.
 * Uses Result pattern: success returns EmitSuccess, failure returns EmitFailure.
 */
export type EmitResult = Result<EmitSuccess, EmitFailure>;

// ============================================================================
// Migration Apply Types
// ============================================================================

/**
 * What `migrate` moves the application space to: the ref `--to` named, which it walks to by a path
 * that provides the ref's invariants, checking and, with consent, recording the policies it
 * declares; or a contract `--to` named by its hash (`@db` and `@empty` resolve to one).
 */
export type MigrateTarget =
  | { readonly kind: 'ref'; readonly ref: NamedRef }
  | { readonly kind: 'hash'; readonly hash: string };

/**
 * Options for the aggregate-walking `migrate` operation.
 *
 * The control-api operation is responsible for: loading the
 * contract-space aggregate, reading per-space signature rows from the
 * live database, plotting per-space paths via `resolveRecordedPath`
 * (replay-only — no synth, no introspection), and dispatching
 * through the shared `runMigration` primitive. The CLI command
 * just resolves the descriptor surface (config, refs, contract
 * envelope, app-space migration packages) and hands the inputs in.
 */
export interface MigrateOptions
  extends PrismaContractSpaceListener,
    UnrecordedSnapshotListener,
    ContractStoringOption {
  /** The command line the advice of a failure, and of the result's `diagnostics`, repeats: its directory, `--config` and whether `--db` was given. */
  readonly invocation: CliInvocation;
  /** Already-validated app contract (the canonical "where we are heading" hash). */
  readonly contract: unknown;
  /**
   * The storage hash of the emitted contract, the one at the config's contract path that
   * `migration new` writes to, as on `DbUpdateOptions`. It differs from `contract` when `target`
   * names a ref or migration whose stored contract the run applies. When absent, failure advice
   * takes `contract` as the emitted one.
   */
  readonly emittedContractHash?: string;
  /** Migrations root directory (`migrations/` under the project). */
  readonly migrationsDir: string;
  /**
   * What the application space walks to. Without it the application space walks to the emitted
   * contract. Extension spaces always walk to their own head.
   */
  readonly target?: MigrateTarget;
  /** Consents to writing the ref's declared policies into the database when they differ from those in force. */
  readonly permitPolicyChange?: boolean;
  /** The caller updated the Prisma contract space earlier in the same command, with `bringPrismaContractSpaceUpToDate`, so a failed apply says that was the only change. */
  readonly prismaContractSpaceApplied?: boolean;
  /**
   * Database connection. If provided, migrate will connect before executing.
   * If omitted, the client must already be connected.
   */
  readonly connection?: unknown;
  /** Optional progress callback for observing operation progress */
  readonly onProgress?: OnControlProgress;
}

/**
 * A single on-disk migration package surfaced to the operation. The
 * SQL family surfaces this shape from the tolerant contract-space
 * aggregate's app packages; the operation hands it through to the
 * framework-neutral aggregate loader's `appMigrationPackages` slot.
 *
 * (Originally named `MigrationApplyStep` for the earlier app-only
 * apply path; the name is kept for compatibility with existing CLI
 * callers and tests.)
 */
export interface MigrationApplyStep {
  readonly dirName: string;
  readonly from: string | null;
  readonly to: string;
  readonly operations: readonly MigrationPlanOperation[];
  /**
   * Sorted, deduplicated invariant ids from `migration.json.providedInvariants`.
   * Verified at load time by `readMigrationPackage` (manifest copy must equal
   * the value derived from `ops.json`).
   */
  readonly providedInvariants: readonly string[];
}

/**
 * Record of a successfully applied per-space migration. One entry per
 * contract space that had pending migrations — empty `applied` means
 * every space was already at its head.
 */
/**
 * One entry per authored migration package applied. Preserves the
 * `migrationsApplied` count semantics (each entry is one migration
 * directory) so `applied.length === migrationsApplied`.
 *
 * Per-space aggregate detail (signatures, ops grouped by space) lives
 * on `perSpace[]`; this list is the per-edge view.
 */
export interface MigrateRanEntry {
  readonly spaceId: string;
  readonly dirName: string;
  readonly migrationHash: string;
  readonly from: string;
  readonly to: string;
  readonly operationsExecuted: number;
}

/**
 * Path-decision summary for the **app space** post-migrate. Surfaced
 * at the top level (and consumed by the cli-journeys suite, which
 * inspects `requiredInvariants`/`satisfiedInvariants`/
 * `selectedPath` to validate invariant routing).
 *
 * Per-space path decisions for extension spaces are not surfaced —
 * extensions own their own ref/invariant control.
 */
export interface MigratePathDecision {
  readonly fromHash: string;
  readonly toHash: string;
  readonly alternativeCount: number;
  readonly tieBreakReasons: readonly string[];
  readonly refName?: string;
  readonly requiredInvariants: readonly string[];
  readonly satisfiedInvariants: readonly string[];
  readonly selectedPath: readonly {
    readonly dirName: string;
    readonly migrationHash: string;
    readonly from: string;
    readonly to: string;
    readonly invariants: readonly string[];
  }[];
}

/**
 * Successful migrate result: the application space's signature after the run, and the per-space breakdown (`perSpace`, in canonical schedule order).
 */
export interface MigrateSuccess {
  readonly migrationsApplied: number;
  /** The application space's contract signature after the run, as `perSpace[].signature` names each space's. */
  readonly signature: { readonly storageHash: string };
  readonly applied: readonly MigrateRanEntry[];
  readonly summary: string;
  /**
   * Per-space breakdown in canonical schedule order (extensions
   * alphabetically, then app). See {@link PerSpaceExecutionEntry}.
   * Always present for the aggregate-walking operation.
   */
  readonly perSpace: ReadonlyArray<PerSpaceExecutionEntry>;
  /**
   * Path-decision data for the app space. Present whenever the
   * graph-walk strategy ran for the app (i.e. always for the
   * aggregate-walking migrate path). Absent only for the no-op
   * "Already up to date" early return when the app has no plan.
   */
  readonly pathDecision?: MigratePathDecision;
  /** The settings the run recorded as the database's policies, with the values they replaced. Present only when it recorded some. */
  readonly databasePoliciesUpdated?: readonly DatabasePolicyDifference[];
  /** The signatures of spaces the project no longer has that the run removed. Present only when it removed some. */
  readonly removedSignatures?: readonly LeftoverSignature[];
  /** Such signatures the run was to remove and did not; the next command that writes signatures removes them. Present only when there are some. */
  readonly signaturesNotRemoved?: readonly SignatureNotRemovedReport[];
  /**
   * What `db migrate` warns about after a success: a data-only migration the run did not run (`MIGRATION.DATA_CHANGE_NOT_RUN`), or one it applied whose contract snapshot it could not read (`MIGRATION.SNAPSHOT_UNRECORDED`). Later releases may report other codes. Present only when there is something to report. A skipped migration is judged by the ref passed in `target`, not by the ref file of the same name.
   *
   * `severity` is `warn` or `info`, never `error`: a run that must stop returns a failure. Any text in an entry, not only `command`, may name the binary as `{bin}`; replace it before showing the entry.
   *
   * `onUnrecordedSnapshot` receives the unread snapshots too, so print one of the two. After a failure only that listener has them: the error's own `diagnostics` do not.
   */
  readonly diagnostics?: readonly Diagnostic[];
}

/** The result of `db migrate`: a failure is the structured error the command reports. */
export type MigrateResult = Result<MigrateSuccess, CliStructuredError>;

// ============================================================================
// Standalone Contract Emit Types
// ============================================================================

/**
 * Options for the standalone executeContractEmit function.
 *
 * `executeContractEmit` is the canonical publication path for both the
 * `prisma contract emit` CLI command and the `@internal/vite-plugin-contract-emit`
 * Vite plugin. Do not duplicate the load → emit → publish dance elsewhere; if a
 * caller needs additional behavior, extend this options shape and update the
 * single implementation rather than building a parallel publication path.
 *
 * Concurrent calls for the same output JSON path are serialized per-output via
 * a FIFO queue; concurrent calls for distinct outputs run in parallel.
 */
export interface ContractEmitOptions {
  /** The already-loaded config. Callers own loading; this operation never reads it from disk. */
  readonly config: PrismaConfig;
  /** Directory the caller was invoked from. */
  readonly cwd: string;
  /**
   * Directory to write contract artifacts into. When set, `contract.json` and
   * `contract.d.ts` are written inside this directory, taking precedence over
   * any output path from the loaded config. The value must be an absolute path;
   * resolution against cwd is the caller's responsibility.
   */
  readonly outputPath?: string;
  /** Give the snapshot of the emitted contract, under its storage hash in the migrations directory, the emitted required capabilities and profile hash when it holds others. Off by default; ignored with `outputPath`. */
  readonly updateSnapshotProfile?: boolean;
  /** Optional AbortSignal for cancelling the in-flight emit */
  readonly signal?: AbortSignal;
  /** Optional progress callback for observing source-resolution and emit spans */
  readonly onProgress?: OnControlProgress;
}

/** The snapshot of the emitted contract that `contract emit` gave the emitted profile. */
export interface RewrittenSnapshot {
  readonly dir: string;
  readonly previousProfileHash: string;
  readonly profileHash: string;
}

/** The snapshot of the emitted contract that `contract emit` could not give the emitted profile, and why. */
export interface SnapshotLeftAlone {
  readonly dir: string;
  readonly kind: NonExhaustive<
    'unreadable' | 'content-mismatch' | 'other-target' | 'no-profile' | 'fails-validation'
  >;
  readonly reason: string;
  /** Whether commands that read the snapshot as it is stored, such as `db migrate --to <ref>`, refuse it. Those that do not refuse it sign new databases with its profile. */
  readonly refusedByReaders: boolean;
}

/**
 * Result from the standalone executeContractEmit function.
 *
 * Always describes the bytes that were just published to disk. Failures throw
 * (config / source-resolution / emit / publish) — callers do not need to
 * branch on a result discriminator.
 */
export interface ContractEmitResult {
  /** Hash of the storage contract (schema-level) */
  readonly storageHash: string;
  /** Hash of the execution contract (if execution section exists) */
  readonly executionHash?: string;
  /** Hash of the profile (target+extensions) */
  readonly profileHash: string;
  /** Paths to the emitted files */
  readonly files: {
    /** Path to the emitted contract.json file */
    readonly json: string;
    /** Path to the emitted contract.d.ts file */
    readonly dts: string;
  };
  /** Each file or directory written under the migrations directory for a composed extension pack's space, with that space's id. Empty when nothing there changed or the contract went to an output path of its own. */
  readonly pinnedFiles: readonly { readonly spaceId: string; readonly path: string }[];
  /** Each pinned folder under the migrations directory that emit removed, because no configured extension has its space any more. Empty with an output path of its own. */
  readonly removedSpaceFolders: readonly { readonly spaceId: string; readonly path: string }[];
  /** Such folders emit could not remove, with the reason; emitting again removes them. */
  readonly spaceFoldersNotRemoved: readonly {
    readonly spaceId: string;
    readonly path: string;
    readonly reason: string;
  }[];
  /** The snapshot of this contract, when `updateSnapshotProfile` gave it the emitted profile in place of another. */
  readonly rewrittenSnapshot?: RewrittenSnapshot;
  /** The snapshot of this contract, when `updateSnapshotProfile` could not tell its profile or could not give it the emitted one. */
  readonly snapshotLeftAlone?: SnapshotLeftAlone;
  /**
   * Warning surfaced by `validateContractDeps` after a successful publication.
   * Callers (CLI, Vite plugin) decide how to render this; the operation does
   * not write to stderr itself. Undefined when no warning was raised.
   */
  readonly validationWarning?: string;
  /** The packages `validationWarning` names: those contract.d.ts imports types from that are not installed. */
  readonly missingTypePackages?: readonly string[];
  /** Warnings the contract source reported while producing the contract. Undefined when there were none. */
  readonly sourceWarnings?: readonly ContractSourceDiagnostic[];
}

// ============================================================================
// Client Interface
// ============================================================================

/**
 * Programmatic control client for Prisma ORM operations.
 *
 * Lifecycle: `connect(connection)` before operations, `close()` when done.
 * Both `init()` and `connect()` are auto-called by operations if needed,
 * but `connect()` requires a connection so must be called explicitly first
 * unless a default connection was provided in options.
 *
 * @see README.md "Programmatic Control API" section for usage examples
 */
export interface ControlClient {
  /**
   * Initializes the client by creating the control plane stack,
   * family instance, and validating framework components.
   *
   * Idempotent (safe to call multiple times).
   * Called automatically by `connect()` if not already initialized.
   */
  init(): void;

  /**
   * Establishes a database connection.
   * Auto-calls `init()` if not already initialized.
   * Must be called before any database operations unless a default connection
   * was provided in options.
   *
   * @param connection - Driver-specific connection input (e.g., URL string for Postgres).
   *   If omitted, uses the default connection from options (if provided).
   * @throws If connection fails, already connected, driver is not configured,
   *   or no connection provided and no default connection in options.
   */
  connect(connection?: unknown, options?: ControlDriverConnectOptions): Promise<void>;

  /**
   * Closes the database connection.
   * Idempotent (safe to call multiple times).
   * After close(), can call `connect()` again with same or different URL.
   */
  close(): Promise<void>;

  /**
   * Verifies database signature matches the contract.
   * Compares storageHash and profileHash.
   *
   * @returns Structured result (ok: false for mismatch, not throwing)
   * @throws If not connected or infrastructure failure
   */
  verify(options: VerifyOptions): Promise<VerifyDatabaseResult>;

  /**
   * Verifies database schema satisfies the contract requirements.
   *
   * @param options.strict - If true, extra tables/columns are issues. Default: false
   * @returns Structured result with schema issues
   * @throws If not connected or infrastructure failure
   */
  schemaVerify(options: SchemaVerifyOptions): Promise<VerifyDatabaseSchemaResult>;

  /**
   * Initializes database schema from contract. In apply mode it first brings the Prisma contract space up to date, as {@link ControlClient.bringPrismaContractSpaceUpToDate} does, and returns a failure of that as its failure.
   * Uses additive-only policy (no destructive changes).
   *
   * @param options.mode - 'plan' to preview, 'apply' to execute
   * @returns Result pattern: Ok with planned/executed operations, NotOk with failure details
   * @throws If not connected, target doesn't support migrations, or infrastructure failure
   */
  dbInit(options: DbInitOptions): Promise<DbInitResult>;

  /**
   * Updates a database schema to match the current contract. In apply mode it first brings the Prisma contract space up to date, as {@link ControlClient.bringPrismaContractSpaceUpToDate} does, and returns a failure of that as its failure.
   * Creates the signature table if it does not exist. No preconditions required.
   * Allows additive, widening, and destructive operation classes.
   *
   * @param options.mode - 'plan' to preview, 'apply' to execute
   * @returns Result pattern: Ok with planned/executed operations, NotOk with failure details
   * @throws If not connected, target doesn't support migrations, or infrastructure failure
   */
  dbUpdate(options: DbUpdateOptions): Promise<DbUpdateResult>;

  /**
   * Verifies the database against every contract space (app + extensions).
   *
   * Loader → aggregate-verifier pipeline:
   * - The loader catches layout / drift / disjointness violations.
   * - The aggregate verifier surfaces signature-vs-on-disk drift and orphan
   *   signatures, and (unless `skipSchema` is true) per-space schema
   *   verification with pre-projection (closes F23).
   *
   * @returns Result pattern: per-space verify results on success;
   *          structured CLI error on signature / loader failure.
   * @throws If not connected or infrastructure failure
   */
  dbVerify(options: DbVerifyOptions): Promise<ExecuteDbVerifyResult>;

  /**
   * First brings the Prisma contract space up to date, as {@link ControlClient.bringPrismaContractSpaceUpToDate} does, and returns a failure of that as its failure. Then verifies every contract space (app and extensions) against the live schema without strict mode, and signs every space that verified, in one transaction where the family supports one.
   *
   * @returns Result pattern: each space's outcome on success; structured CLI error on loader failure.
   * @throws If not connected or infrastructure failure
   */
  dbSign(options: DbSignOptions): Promise<ExecuteDbSignResult>;

  /**
   * Brings the Prisma contract space up to date with the installed target package, by applying the contract space its control descriptor carries, before anything else reads the database. `dbInit` and `dbUpdate` in apply mode, `dbSign` and `migrate` do it themselves; a caller that reads the database's rows before calling one of them calls this first. Resolves `undefined` when the target carries no such space.
   *
   * @throws A structured CLI error when the space's migrations fail, `MIGRATION.INSTALLED_SPACE_UNREACHABLE` when this release cannot use the database's row of the space, and `MIGRATION.CONTRACT_STORE_UNSUPPORTED`, before it changes anything, under `ledgerContracts: true` where the family keeps no contract store
   */
  bringPrismaContractSpaceUpToDate(
    options?: ContractStoringOption,
  ): Promise<InstalledContractSpaceApplied | undefined>;

  /**
   * Reads the contract signature from the database.
   * Returns null if no signature exists (fresh database).
   *
   * @throws If not connected or infrastructure failure
   */
  readSignature(): Promise<ContractSignatureRecord | null>;

  /**
   * Reads the signature row of every contract space recorded in the database, except the Prisma contract space, which holds Prisma's own tables. A space the project no longer declares, such as a removed extension's or another application's, is included.
   */
  readAllSignatures(): Promise<ReadonlyMap<string, ContractSignatureRecord>>;

  /**
   * Reads the database's config, which records its policies: the one record for the whole database, whatever contract spaces it has signed.
   */
  readDatabaseConfig(): Promise<DatabaseConfigRecord>;

  /**
   * Reads the per-migration ledger journal for `space` in apply order, or, without `space`, for every contract space recorded in the database except the Prisma contract space, which holds Prisma's own tables. Returns an empty array when the ledger store does not yet exist or has no rows for that space.
   */
  readLedger(space?: string): Promise<readonly LedgerEntryRecord[]>;

  /**
   * Reads the contract the database's contract store holds under `storageHash`, as it was stored: `unsupported` where the family keeps no contract store, so the target never stores contracts, and `missing` where the store holds none under that hash. A reader can tell those two apart, but not why a contract is missing: on PostgreSQL a migration applied with storing off reads as `missing`, like one whose snapshot was missing or malformed when it was applied, and either reads as `found` when an earlier migration stored a contract under the same hash.
   *
   * Every contract this release stores is a contract document, with its `formatVersion`. A contract an earlier release stored may lack `formatVersion`, because it was stored from the contract Prisma built in memory, so a reader should accept a document without one.
   *
   * @throws `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND` when an earlier release left Prisma's own tables in another form and no command has brought them up to date, as the other reads of the database do
   */
  readContract(storageHash: string): Promise<ReadContractResult>;

  /**
   * First brings the Prisma contract space up to date, as {@link ControlClient.bringPrismaContractSpaceUpToDate} does, and returns a failure of that as its failure. Then advances the database along the migration graph to the target contract, with full execution checks.
   * The Prisma contract space's phase commits first and stays applied when a later space fails. On a target whose DDL is transactional a failure rolls back every application and extension space; otherwise the operations that already ran stay applied.
   * Resume-safe: re-running after failure picks up from the signature of each space.
   *
   * @param options.contract - The target contract to migrate to
   * @param options.migrationsDir - Root migrations directory (`migrations/` under the project)
   * @param options.ref - The application space's target, when `--to` named one
   * @param options.permitPolicyChange - Consents to writing the ref's declared policies
   * @returns Result pattern: Ok with migration details, NotOk with failure details
   * @throws If not connected, target doesn't support migrations, or infrastructure failure
   */
  migrate(options: MigrateOptions): Promise<MigrateResult>;

  /**
   * Introspects the database schema.
   *
   * @returns Raw schema IR
   * @throws If not connected or infrastructure failure
   */
  introspect(options?: IntrospectOptions): Promise<unknown>;

  /**
   * Converts a schema IR to a schema view for CLI tree rendering.
   * Delegates to the family instance's toSchemaView method.
   *
   * @param schemaIR - The schema IR from introspect()
   * @returns CoreSchemaView if the family supports it, undefined otherwise
   */
  toSchemaView(schemaIR: unknown): CoreSchemaView | undefined;

  /**
   * Infers a PSL contract AST from an introspected schema IR.
   * Delegates to the family instance's inferPslContract method.
   *
   * @param schemaIR - The schema IR from introspect()
   * @param options - The capability lists the configured contract source supplies, which the inferred `capabilities` block includes
   * @returns PslDocumentAst if the family supports the capability, undefined otherwise
   */
  inferPslContract(
    schemaIR: unknown,
    options?: PslContractInferOptions,
  ): Promise<PslDocumentAst | undefined>;

  /**
   * Returns the assembled PSL block descriptors from the control stack — the full
   * set of extension-contributed top-level block descriptors. The CLI's
   * `contract infer` command threads these through to `printPsl` so
   * extension-contributed blocks in the inferred AST round-trip back to PSL
   * source. Forces `init()` so the stack is built before access.
   */
  getPslBlockDescriptors(): AuthoringPslBlockDescriptorNamespace;

  /**
   * Renders a textual preview of a migration plan's operations for the CLI's
   * "DDL preview" output. Delegates to the family instance's
   * `toOperationPreview` method.
   *
   * @param operations - The migration plan operations to render
   * @returns OperationPreview if the family supports the capability, undefined otherwise
   */
  toOperationPreview(operations: readonly MigrationPlanOperation[]): OperationPreview | undefined;

  /**
   * Emits the contract to JSON and TypeScript declarations.
   * This is an offline operation that does NOT require a database connection.
   * Uses `init()` to create the stack but does NOT call `connect()`.
   *
   * @returns Result pattern: Ok with emit details, NotOk with failure details
   */
  emit(options: EmitOptions): Promise<EmitResult>;

  /**
   * Renders the `contract.d.ts` text for a `contract.json` that was already
   * emitted. A snapshot of a contract is that JSON plus these declarations, so
   * whoever writes a snapshot renders them from the JSON it is storing rather
   * than reading a sibling file that may have drifted or gone missing.
   * Offline: uses `init()` but never `connect()`.
   */
  renderContractDts(options: RenderContractDtsOptions): Promise<RenderContractDtsResult>;
}
