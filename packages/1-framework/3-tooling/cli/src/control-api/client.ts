import type { ContractSourceDiagnostic } from '@internal/config/config-types';
import { computeStorageHash } from '@internal/contract/hashing';
import { isContractBuiltInMemory } from '@internal/contract/stored-format';
import type {
  Contract,
  ContractSignatureRecord,
  LedgerEntryRecord,
} from '@internal/contract/types';
import { emit as emitContractArtifacts } from '@internal/emitter';
import { CliStructuredError } from '@internal/errors/control';
import type { AuthoringPslBlockDescriptorNamespace } from '@internal/framework-components/authoring';
import type { TargetBoundComponentDescriptor } from '@internal/framework-components/components';
import type {
  ControlAdapterInstance,
  ControlDriverConnectOptions,
  ControlDriverInstance,
  ControlFamilyInstance,
  ControlStack,
  CoreSchemaView,
  DatabaseConfigRecord,
  MigrationPlanOperation,
  OperationPreview,
  VerifyDatabaseResult,
  VerifyDatabaseSchemaResult,
} from '@internal/framework-components/control';
import {
  APP_SPACE_ID,
  createControlStack,
  hasContractStore,
  hasMigrations,
  hasOperationPreview,
  hasProvidedCapabilities,
  hasPslContractInfer,
  hasSchemaView,
  isPrismaContractSpace,
  PRISMA_CONTRACT_SPACE_ID,
} from '@internal/framework-components/control';
import type { PslDocumentAst } from '@internal/framework-components/psl-ast';
import type { SnapshotContentVerifier } from '@internal/migration-tools/contract-snapshot-store';
import { MigrationToolsError } from '@internal/migration-tools/errors';
import {
  applyInstalledContractSpace,
  type InstalledContractSpaceApplied,
} from '@internal/migration-tools/spaces';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import { notOk, ok, type Result } from '@internal/utils/result';
import { isStructuredError, structuredError } from '@internal/utils/structured-error';
import { errorContractTypesModuleMissing } from '../utils/cli-errors';
import { contractValidationMeta } from '../utils/contract-validation-meta';
import { assertFrameworkComponentsCompatible } from '../utils/framework-components';
import { prismaContractSpaceRunnerFailureError } from '../utils/prisma-contract-space-failure';
import { snapshotVerifierFor } from '../utils/snapshot-content-verification';
import { enrichContract } from './contract-enrichment';
import { isReportedAsItself } from './operations/caught-errors';
import { type ContractStoring, contractStoringOf } from './operations/contract-storing';
import { executeDbInit } from './operations/db-init';
import { type ExecuteDbSignResult, executeDbSign } from './operations/db-sign';
import { executeDbUpdate } from './operations/db-update';
import { type ExecuteDbVerifyResult, executeDbVerify } from './operations/db-verify';
import { loadContractSourceWithStack } from './operations/load-contract-source';
import { executeMigrate } from './operations/migrate';
import type { RenderContractDtsOptions, RenderContractDtsResult } from './render-contract-dts';
import type {
  ContractStoringOption,
  ControlActionName,
  ControlClient,
  ControlClientOptions,
  DbInitOptions,
  DbInitResult,
  DbSignOptions,
  DbUpdateOptions,
  DbUpdateResult,
  DbVerifyOptions,
  EmitOptions,
  EmitResult,
  IntrospectOptions,
  MigrateOptions,
  MigrateResult,
  OnControlProgress,
  ReadContractResult,
  SchemaVerifyOptions,
  VerifyOptions,
} from './types';

/**
 * Creates a programmatic control client for Prisma ORM operations.
 *
 * The client accepts framework component descriptors at creation time,
 * manages driver lifecycle via connect()/close(), and exposes domain
 * operations that delegate to the existing family instance methods.
 *
 * @see {@link ControlClient} for the client interface
 * @see README.md "Programmatic Control API" section for usage examples
 */
function sourceWarningsOf(warnings: readonly ContractSourceDiagnostic[]): {
  readonly sourceWarnings?: readonly ContractSourceDiagnostic[];
} {
  return ifDefined('sourceWarnings', warnings.length > 0 ? warnings : undefined);
}

/** Whether bringing the Prisma contract space up to date applied a migration in this command. */
function appliedNow(prismaContractSpace: InstalledContractSpaceApplied | undefined): boolean {
  return prismaContractSpace?.outcome === 'applied';
}

export function createControlClient(options: ControlClientOptions): ControlClient {
  return new ControlClientImpl(options);
}

/**
 * Implementation of ControlClient.
 * Manages initialization and connection state, delegates operations to family instance.
 */
class ControlClientImpl implements ControlClient {
  private readonly options: ControlClientOptions;
  private stack: ControlStack | null = null;
  private driver: ControlDriverInstance<string, string> | null = null;
  private familyInstance: ControlFamilyInstance<string, unknown> | null = null;
  private frameworkComponents: ReadonlyArray<
    TargetBoundComponentDescriptor<string, string>
  > | null = null;
  private initialized = false;
  private readonly defaultConnection: unknown;
  /** One per client so the verified-hash memo spans operations (e.g. db update's pre-plan + consented apply). */
  private readonly snapshotVerifier: SnapshotContentVerifier | undefined;

  constructor(options: ControlClientOptions) {
    this.options = options;
    this.defaultConnection = options.connection;
    this.snapshotVerifier = snapshotVerifierFor(options);
  }

  init(): void {
    if (this.initialized) {
      return; // Idempotent
    }

    this.stack = createControlStack({
      family: this.options.family,
      target: this.options.target,
      adapter: this.options.adapter,
      driver: this.options.driver,
      extensions: this.options.extensions,
    });

    this.familyInstance = this.options.family.create(this.stack);

    // Validate and type-narrow framework components
    const rawComponents = [
      this.options.target,
      this.options.adapter,
      ...(this.options.extensions ?? []),
    ];
    this.frameworkComponents = assertFrameworkComponentsCompatible(
      this.options.family.familyId,
      this.options.target.targetId,
      rawComponents,
    );

    this.initialized = true;
  }

  async connect(connection?: unknown, options?: ControlDriverConnectOptions): Promise<void> {
    // Auto-init if needed
    this.init();

    if (this.driver) {
      throw new CliStructuredError(
        'DRIVER.ALREADY_CONNECTED',
        'Already connected. Call close() before reconnecting.',
      );
    }

    // Resolve connection: argument > default from options
    const resolvedConnection = connection ?? this.defaultConnection;
    if (resolvedConnection === undefined) {
      throw new CliStructuredError(
        'CONFIG.DB_CONNECTION_REQUIRED',
        'No connection provided. Pass a connection to connect() or provide a default connection when creating the client.',
      );
    }

    // Check for driver descriptor
    if (!this.stack?.driver) {
      throw new CliStructuredError(
        'CONFIG.DRIVER_REQUIRED',
        'Driver is not configured. Pass a driver descriptor when creating the control client to enable database operations.',
      );
    }

    this.driver = await this.stack.driver.create(
      blindCast<
        Parameters<typeof this.stack.driver.create>[0],
        'Connection shape is validated by the selected driver at runtime'
      >(resolvedConnection),
      options,
    );
  }

  async close(): Promise<void> {
    if (this.driver) {
      await this.driver.close();
      this.driver = null;
    }
  }

  /** A contract that Prisma built in memory, printed again by the target so the family validates it from its file format; anything else is a stored document, read through its format version. */
  private contractDocument(contractOrDocument: unknown): unknown {
    return isContractBuiltInMemory(contractOrDocument)
      ? this.options.target.contractSerializer.serializeContract(
          blindCast<Contract, 'isContractBuiltInMemory accepted it as a contract Prisma built'>(
            contractOrDocument,
          ),
        )
      : contractOrDocument;
  }

  /**
   * Construct the control adapter once for a migration operation and return
   * it, mirroring how the runtime plane builds the execution adapter once in
   * `createExecutionStack`. Only `dbInit` / `dbUpdate` need it (it lowers the
   * planner's DDL); read-only operations never build it. The descriptor is
   * optional on the stack — targets without migrations omit it.
   */
  private buildControlAdapter(): ControlAdapterInstance<string, string> {
    this.init();
    if (!this.stack?.adapter) {
      throw new CliStructuredError(
        'MIGRATION.TARGET_UNSUPPORTED',
        `Target "${this.options.target.targetId}" requires an adapter for migrations`,
      );
    }
    return this.stack.adapter.create(this.stack);
  }

  private async ensureConnected(): Promise<{
    driver: ControlDriverInstance<string, string>;
    familyInstance: ControlFamilyInstance<string, unknown>;
    frameworkComponents: ReadonlyArray<TargetBoundComponentDescriptor<string, string>>;
  }> {
    // Auto-init if needed
    this.init();

    // Auto-connect if not connected and default connection is available
    if (!this.driver && this.defaultConnection !== undefined) {
      await this.connect(this.defaultConnection);
    }

    if (!this.driver || !this.familyInstance || !this.frameworkComponents) {
      throw new CliStructuredError(
        'DRIVER.NOT_CONNECTED',
        'Not connected. Call connect(connection) first.',
      );
    }
    return {
      driver: this.driver,
      familyInstance: this.familyInstance,
      frameworkComponents: this.frameworkComponents,
    };
  }

  private async connectWithProgress(
    connection: unknown | undefined,
    action: ControlActionName,
    onProgress?: OnControlProgress,
  ): Promise<void> {
    if (connection === undefined) return;
    onProgress?.({
      action,
      kind: 'spanStart',
      spanId: 'connect',
      label: 'Connecting to database...',
    });
    try {
      await this.connect(connection);
      onProgress?.({ action, kind: 'spanEnd', spanId: 'connect', outcome: 'ok' });
    } catch (error) {
      onProgress?.({ action, kind: 'spanEnd', spanId: 'connect', outcome: 'error' });
      throw error;
    }
  }

  async verify(options: VerifyOptions): Promise<VerifyDatabaseResult> {
    const { onProgress } = options;
    await this.connectWithProgress(options.connection, 'verify', onProgress);
    const { driver, familyInstance } = await this.ensureConnected();

    // Validate contract using family instance
    let contract: Contract;
    try {
      contract = familyInstance.deserializeContract(this.contractDocument(options.contract));
    } catch (error) {
      if (isReportedAsItself(error)) throw error;
      const message = error instanceof Error ? error.message : String(error);
      throw structuredError('CONTRACT.VALIDATION_FAILED', message, {
        cause: error,
        ...ifDefined('meta', contractValidationMeta(error)),
      });
    }

    // Emit verify span
    onProgress?.({
      action: 'verify',
      kind: 'spanStart',
      spanId: 'verify',
      label: 'Verifying contract signature...',
    });

    try {
      // Delegate to family instance verify method
      // Note: We pass empty strings for contractPath/configPath since the programmatic
      // API doesn't deal with file paths. The family instance accepts these as optional
      // metadata for error reporting.
      const result = await familyInstance.verify({
        driver,
        contract,
        expectedTargetId: this.options.target.targetId,
        contractPath: '',
      });

      onProgress?.({
        action: 'verify',
        kind: 'spanEnd',
        spanId: 'verify',
        outcome: result.ok ? 'ok' : 'error',
      });

      return result;
    } catch (error) {
      onProgress?.({
        action: 'verify',
        kind: 'spanEnd',
        spanId: 'verify',
        outcome: 'error',
      });
      throw error;
    }
  }

  async schemaVerify(options: SchemaVerifyOptions): Promise<VerifyDatabaseSchemaResult> {
    const { onProgress } = options;
    await this.connectWithProgress(options.connection, 'schemaVerify', onProgress);
    const { driver, familyInstance, frameworkComponents } = await this.ensureConnected();

    // Validate contract using family instance
    let contract: Contract;
    try {
      contract = familyInstance.deserializeContract(this.contractDocument(options.contract));
    } catch (error) {
      if (isReportedAsItself(error)) throw error;
      const message = error instanceof Error ? error.message : String(error);
      throw structuredError('CONTRACT.VALIDATION_FAILED', message, {
        cause: error,
        ...ifDefined('meta', contractValidationMeta(error)),
      });
    }

    // Emit schemaVerify span
    onProgress?.({
      action: 'schemaVerify',
      kind: 'spanStart',
      spanId: 'schemaVerify',
      label: 'Verifying database schema...',
    });

    try {
      // Introspect the live schema, then verify the contract against
      // it. Composing the two primitives here keeps the family
      // interface a single synchronous verifier and gives callers
      // (and tests) explicit control over the introspected schema.
      const schema = await familyInstance.introspect({ driver, contract });
      const result = familyInstance.verifySchema({
        contract,
        schema,
        strict: options.strict ?? false,
        frameworkComponents,
      });

      onProgress?.({
        action: 'schemaVerify',
        kind: 'spanEnd',
        spanId: 'schemaVerify',
        outcome: result.ok ? 'ok' : 'error',
      });

      return result;
    } catch (error) {
      onProgress?.({
        action: 'schemaVerify',
        kind: 'spanEnd',
        spanId: 'schemaVerify',
        outcome: 'error',
      });
      throw error;
    }
  }

  async dbInit(options: DbInitOptions): Promise<DbInitResult> {
    const { onProgress } = options;
    const storing = this.contractStoring(options.ledgerContracts);
    if (!storing.ok) return storing;
    await this.connectWithProgress(options.connection, 'dbInit', onProgress);
    const { driver, familyInstance, frameworkComponents } = await this.ensureConnected();

    if (!hasMigrations(this.options.target)) {
      throw new CliStructuredError(
        'MIGRATION.TARGET_UNSUPPORTED',
        `Target "${this.options.target.targetId}" does not support migrations`,
      );
    }

    const adapter = this.buildControlAdapter();

    let contract: Contract;
    try {
      contract = familyInstance.deserializeContract(this.contractDocument(options.contract));
    } catch (error) {
      if (isReportedAsItself(error)) throw error;
      const message = error instanceof Error ? error.message : String(error);
      throw structuredError('CONTRACT.VALIDATION_FAILED', message, {
        cause: error,
        ...ifDefined('meta', contractValidationMeta(error)),
      });
    }

    let prismaContractSpaceApplied = false;
    if (options.mode === 'apply') {
      const prismaContractSpace = await this.applyPrismaContractSpace(
        options.onPrismaContractSpaceApplied,
      );
      if (!prismaContractSpace.ok) return notOk(prismaContractSpace.failure);
      prismaContractSpaceApplied = appliedNow(prismaContractSpace.value);
    }
    return executeDbInit({
      driver,
      prismaContractSpaceApplied,
      invocation: options.invocation,
      ...ifDefined('onPlannerWarnings', options.onPlannerWarnings),
      ...ifDefined('onUnrecordedSnapshot', options.onUnrecordedSnapshot),
      adapter,
      familyInstance,
      contract,
      mode: options.mode,
      migrations: this.options.target.migrations,
      contractSerializer: this.options.target.contractSerializer,
      frameworkComponents,
      migrationsDir: options.migrationsDir,
      targetId: this.options.target.targetId,
      extensions: this.options.extensions ?? [],
      ...ifDefined('ledgerContracts', options.ledgerContracts),
      ...ifDefined('verifySnapshotContent', this.snapshotVerifier),
      ...ifDefined('onProgress', onProgress),
    });
  }

  async dbUpdate(options: DbUpdateOptions): Promise<DbUpdateResult> {
    const { onProgress } = options;
    const storing = this.contractStoring(options.ledgerContracts);
    if (!storing.ok) return storing;
    await this.connectWithProgress(options.connection, 'dbUpdate', onProgress);
    const { driver, familyInstance, frameworkComponents } = await this.ensureConnected();

    if (!hasMigrations(this.options.target)) {
      throw new CliStructuredError(
        'MIGRATION.TARGET_UNSUPPORTED',
        `Target "${this.options.target.targetId}" does not support migrations`,
      );
    }

    const adapter = this.buildControlAdapter();

    let contract: Contract;
    try {
      contract = familyInstance.deserializeContract(this.contractDocument(options.contract));
    } catch (error) {
      if (isReportedAsItself(error)) throw error;
      const message = error instanceof Error ? error.message : String(error);
      throw structuredError('CONTRACT.VALIDATION_FAILED', message, {
        cause: error,
        ...ifDefined('meta', contractValidationMeta(error)),
      });
    }

    let prismaContractSpaceApplied = false;
    if (options.mode === 'apply') {
      const prismaContractSpace = await this.applyPrismaContractSpace(
        options.onPrismaContractSpaceApplied,
      );
      if (!prismaContractSpace.ok) return notOk(prismaContractSpace.failure);
      prismaContractSpaceApplied = appliedNow(prismaContractSpace.value);
    }
    return executeDbUpdate({
      driver,
      prismaContractSpaceApplied,
      invocation: options.invocation,
      ...ifDefined('onPlannerWarnings', options.onPlannerWarnings),
      ...ifDefined('onUnrecordedSnapshot', options.onUnrecordedSnapshot),
      ...ifDefined('onUnreadableOrigin', options.onUnreadableOrigin),
      adapter,
      familyInstance,
      contract,
      mode: options.mode,
      migrations: this.options.target.migrations,
      contractSerializer: this.options.target.contractSerializer,
      frameworkComponents,
      migrationsDir: options.migrationsDir,
      targetId: this.options.target.targetId,
      extensions: this.options.extensions ?? [],
      ...ifDefined('acceptDataLoss', options.acceptDataLoss),
      ...ifDefined('acceptAccessChanges', options.acceptAccessChanges),
      ...ifDefined('ref', options.ref),
      ...ifDefined('permitPolicyChange', options.permitPolicyChange),
      ...ifDefined('emittedContractHash', options.emittedContractHash),
      ...ifDefined('statements', options.statements),
      answerQuestions: options.answerQuestions,
      ...ifDefined('ledgerContracts', options.ledgerContracts),
      ...ifDefined('verifySnapshotContent', this.snapshotVerifier),
      ...ifDefined('onProgress', onProgress),
    });
  }

  async dbVerify(options: DbVerifyOptions): Promise<ExecuteDbVerifyResult> {
    const { onProgress } = options;
    await this.connectWithProgress(options.connection, 'dbVerify', onProgress);
    const { driver, familyInstance, frameworkComponents } = await this.ensureConnected();

    return executeDbVerify({
      driver,
      familyInstance,
      contract: options.contract,
      migrationsDir: options.migrationsDir,
      targetId: this.options.target.targetId,
      extensions: this.options.extensions ?? [],
      frameworkComponents,
      mode: options.strict ? 'strict' : 'lenient',
      skipSchema: options.skipSchema,
      skipSignature: options.skipSignature,
      ...ifDefined('prismaContractSpace', this.options.target.contractSpace),
      ...ifDefined('invocation', options.invocation),
      ...ifDefined('verifySnapshotContent', this.snapshotVerifier),
      ...ifDefined('onProgress', onProgress),
    });
  }

  async dbSign(options: DbSignOptions): Promise<ExecuteDbSignResult> {
    const { onProgress } = options;
    await this.connectWithProgress(options.connection, 'dbSign', onProgress);
    const { driver, familyInstance, frameworkComponents } = await this.ensureConnected();

    const prismaContractSpace = await this.applyPrismaContractSpace(
      options.onPrismaContractSpaceApplied,
    );
    if (!prismaContractSpace.ok) return notOk(prismaContractSpace.failure);
    return executeDbSign({
      driver,
      familyInstance,
      contract: options.contract,
      migrationsDir: options.migrationsDir,
      targetId: this.options.target.targetId,
      extensions: this.options.extensions ?? [],
      frameworkComponents,
      invocation: options.invocation,
      ...ifDefined('force', options.force),
      ...ifDefined('verifySnapshotContent', this.snapshotVerifier),
      ...ifDefined('onProgress', onProgress),
    });
  }

  async bringPrismaContractSpaceUpToDate(
    options?: ContractStoringOption,
  ): Promise<InstalledContractSpaceApplied | undefined> {
    const storing = this.contractStoring(options?.ledgerContracts);
    if (!storing.ok) throw storing.failure;
    const applied = await this.applyPrismaContractSpace(undefined);
    if (!applied.ok) throw applied.failure;
    return applied.value;
  }

  /** The Prisma contract space brought up to date, with a failure returned rather than thrown, for the methods that return a `Result`. */
  private async applyPrismaContractSpace(
    onApplied: ((applied: InstalledContractSpaceApplied) => void) | undefined,
  ): Promise<Result<InstalledContractSpaceApplied | undefined, CliStructuredError>> {
    const { driver, familyInstance, frameworkComponents } = await this.ensureConnected();
    const { target } = this.options;
    if (target.contractSpace === undefined || !hasMigrations(target)) return ok(undefined);
    let applied: Awaited<ReturnType<typeof applyInstalledContractSpace>>;
    try {
      applied = await applyInstalledContractSpace({
        spaceId: PRISMA_CONTRACT_SPACE_ID,
        contractSpace: target.contractSpace,
        driver,
        familyInstance,
        migrations: target.migrations,
        frameworkComponents,
      });
    } catch (error) {
      if (
        error instanceof MigrationToolsError &&
        error.code === 'MIGRATION.INSTALLED_SPACE_UNREACHABLE'
      ) {
        return notOk(error);
      }
      throw error;
    }
    if (!applied.ok) {
      const earlierReleaseRecords =
        applied.failure.meta.failedCheck === undefined || (await this.holdsEarlierReleaseRecords());
      return notOk(
        prismaContractSpaceRunnerFailureError(applied.failure, { earlierReleaseRecords }),
      );
    }
    if (applied.value.outcome === 'applied') onApplied?.(applied.value);
    return ok(applied.value);
  }

  /**
   * Whether an earlier release of Prisma 8 set up its records in the database: the Prisma contract space has a signature row, or the family refuses the read because the records are still where a release candidate kept them. Any other result, a refused read included, reads as a database getting Prisma's records for the first time: there, a project's own table or schema of one of Prisma's names is what the read meets, and the failed check already says what to do with it.
   */
  private async holdsEarlierReleaseRecords(): Promise<boolean> {
    const { driver, familyInstance } = await this.ensureConnected();
    try {
      return (await familyInstance.readAllSignatures({ driver })).has(PRISMA_CONTRACT_SPACE_ID);
    } catch (error) {
      return isStructuredError(error) && error.code === 'CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND';
    }
  }

  async readSignature(): Promise<ContractSignatureRecord | null> {
    const { driver, familyInstance } = await this.ensureConnected();
    // The CLI client's readSignature reads the app's signature. Per-extension
    // readers go through the orchestrator's per-space planner / runner
    // boundary, which threads the extension's space id through the
    // family interface explicitly.
    return familyInstance.readSignature({ driver, space: APP_SPACE_ID });
  }

  async readAllSignatures(): Promise<ReadonlyMap<string, ContractSignatureRecord>> {
    const { driver, familyInstance } = await this.ensureConnected();
    const signatures = await familyInstance.readAllSignatures({ driver });
    return new Map([...signatures].filter(([space]) => !isPrismaContractSpace(space)));
  }

  async readDatabaseConfig(): Promise<DatabaseConfigRecord> {
    const { driver, familyInstance } = await this.ensureConnected();
    return familyInstance.readDatabaseConfig({ driver });
  }

  /** Reads the per-migration journal of `space`, or, without it, of every recorded space except the Prisma contract space. */
  async readLedger(space?: string): Promise<readonly LedgerEntryRecord[]> {
    const { driver, familyInstance } = await this.ensureConnected();
    const entries = await familyInstance.readLedger({ driver, ...ifDefined('space', space) });
    return space === undefined
      ? entries.filter((entry) => !isPrismaContractSpace(entry.space))
      : entries;
  }

  async readContract(storageHash: string): Promise<ReadContractResult> {
    const { driver, familyInstance } = await this.ensureConnected();
    if (!hasContractStore(familyInstance)) return { kind: 'unsupported' };
    const contractJson = await familyInstance.readContract({ driver, storageHash });
    return contractJson === undefined ? { kind: 'missing' } : { kind: 'found', contractJson };
  }

  /** Refuses `ledgerContracts: true` where the family keeps no contract store, before the client connects. */
  private contractStoring(
    ledgerContracts: boolean | undefined,
  ): Result<ContractStoring, CliStructuredError> {
    this.init();
    if (!this.familyInstance) {
      throw new InvariantError('Family instance was not initialized. This is a bug.');
    }
    return contractStoringOf(ledgerContracts, this.familyInstance, this.options.target.targetId);
  }

  async migrate(options: MigrateOptions): Promise<MigrateResult> {
    const { onProgress } = options;
    const storing = this.contractStoring(options.ledgerContracts);
    if (!storing.ok) return storing;
    await this.connectWithProgress(options.connection, 'migrate', onProgress);
    const { driver, familyInstance, frameworkComponents } = await this.ensureConnected();

    if (!hasMigrations(this.options.target)) {
      throw new CliStructuredError(
        'MIGRATION.TARGET_UNSUPPORTED',
        `Target "${this.options.target.targetId}" does not support migrations`,
      );
    }

    let contract: Contract;
    try {
      contract = familyInstance.deserializeContract(this.contractDocument(options.contract));
    } catch (error) {
      if (isReportedAsItself(error)) throw error;
      const message = error instanceof Error ? error.message : String(error);
      throw structuredError('CONTRACT.VALIDATION_FAILED', message, {
        cause: error,
        ...ifDefined('meta', contractValidationMeta(error)),
      });
    }

    const prismaContractSpace = await this.applyPrismaContractSpace(
      options.onPrismaContractSpaceApplied,
    );
    if (!prismaContractSpace.ok) return notOk(prismaContractSpace.failure);
    return executeMigrate({
      driver,
      prismaContractSpaceApplied:
        options.prismaContractSpaceApplied === true || appliedNow(prismaContractSpace.value),
      invocation: options.invocation,
      familyInstance,
      contract,
      migrations: this.options.target.migrations,
      contractSerializer: this.options.target.contractSerializer,
      frameworkComponents,
      migrationsDir: options.migrationsDir,
      extensions: this.options.extensions ?? [],
      targetId: this.options.target.targetId,
      ...ifDefined('target', options.target),
      ...ifDefined('permitPolicyChange', options.permitPolicyChange),
      ...ifDefined('ledgerContracts', options.ledgerContracts),
      ...ifDefined('verifySnapshotContent', this.snapshotVerifier),
      ...ifDefined('onUnrecordedSnapshot', options.onUnrecordedSnapshot),
      ...ifDefined('onProgress', onProgress),
    });
  }

  async introspect(options?: IntrospectOptions): Promise<unknown> {
    const onProgress = options?.onProgress;
    await this.connectWithProgress(options?.connection, 'introspect', onProgress);
    const { driver, familyInstance } = await this.ensureConnected();

    // TODO: Pass schema option to familyInstance.introspect when schema filtering is implemented
    const _schema = options?.schema;
    void _schema;

    // Emit introspect span
    onProgress?.({
      action: 'introspect',
      kind: 'spanStart',
      spanId: 'introspect',
      label: 'Introspecting database schema...',
    });

    try {
      const result = await familyInstance.introspect({ driver });

      onProgress?.({
        action: 'introspect',
        kind: 'spanEnd',
        spanId: 'introspect',
        outcome: 'ok',
      });

      return result;
    } catch (error) {
      onProgress?.({
        action: 'introspect',
        kind: 'spanEnd',
        spanId: 'introspect',
        outcome: 'error',
      });
      throw error;
    }
  }

  toSchemaView(schemaIR: unknown): CoreSchemaView | undefined {
    this.init();
    if (this.familyInstance && hasSchemaView(this.familyInstance)) {
      return this.familyInstance.toSchemaView(schemaIR);
    }
    return undefined;
  }

  async inferPslContract(schemaIR: unknown): Promise<PslDocumentAst | undefined> {
    this.init();
    if (this.familyInstance && hasPslContractInfer(this.familyInstance)) {
      return this.familyInstance.inferPslContract(schemaIR);
    }
    return undefined;
  }

  providedCapabilities(schemaIR: unknown): readonly string[] | undefined {
    this.init();
    if (this.familyInstance && hasProvidedCapabilities(this.familyInstance)) {
      return this.familyInstance.providedCapabilities(schemaIR);
    }
    return undefined;
  }

  getPslBlockDescriptors(): AuthoringPslBlockDescriptorNamespace {
    this.init();
    return this.stack!.authoringContributions.pslBlockDescriptors;
  }

  toOperationPreview(operations: readonly MigrationPlanOperation[]): OperationPreview | undefined {
    this.init();
    if (this.familyInstance && hasOperationPreview(this.familyInstance)) {
      return this.familyInstance.toOperationPreview(operations);
    }
    return undefined;
  }

  async emit(options: EmitOptions): Promise<EmitResult> {
    const { onProgress, contractConfig } = options;
    if (!contractConfig.typesModule) {
      throw errorContractTypesModuleMissing();
    }

    // Ensure initialized (creates stack and family instance)
    // emit() does NOT require a database connection
    this.init();

    if (!this.familyInstance) {
      throw new InvariantError('Family instance was not initialized. This is a bug.');
    }

    onProgress?.({
      action: 'emit',
      kind: 'spanStart',
      spanId: 'resolveSource',
      label: 'Resolving contract source...',
    });

    const loaded = await loadContractSourceWithStack({
      stack: this.stack!,
      source: contractConfig.source,
      cwd: undefined,
    });
    onProgress?.({
      action: 'emit',
      kind: 'spanEnd',
      spanId: 'resolveSource',
      outcome: loaded.ok ? 'ok' : 'error',
    });
    if (!loaded.ok) {
      const { error, sourceDiagnostics, warnings } = loaded.failure;
      const thrownBySource = error.code !== 'CONTRACT.SOURCE_LOAD_FAILED';
      return notOk({
        code: 'CONTRACT_SOURCE_INVALID',
        summary: sourceDiagnostics?.summary ?? error.message,
        why: error.why,
        meta: thrownBySource ? { code: error.code, ...error.meta } : sourceDiagnostics?.meta,
        ...ifDefined('diagnostics', sourceDiagnostics),
        ...sourceWarningsOf(warnings),
      });
    }
    const { contract, warnings } = loaded.value;

    // Emit contract
    onProgress?.({
      action: 'emit',
      kind: 'spanStart',
      spanId: 'emit',
      label: 'Emitting contract...',
    });

    try {
      const enrichedIR = enrichContract(contract, this.frameworkComponents ?? []);
      const rawContractJson = this.options.target.contractSerializer.serializeContract(enrichedIR);

      let deserializedContract: Contract;
      try {
        deserializedContract = this.familyInstance.deserializeContract(rawContractJson);
      } catch (error) {
        onProgress?.({
          action: 'emit',
          kind: 'spanEnd',
          spanId: 'emit',
          outcome: 'error',
        });
        const message = error instanceof Error ? error.message : String(error);
        return notOk({
          code: 'CONTRACT_VALIDATION_FAILED',
          summary: 'Contract validation failed',
          why: message,
          meta: undefined,
          ...sourceWarningsOf(warnings),
        });
      }

      const result = await this.emitArtifacts(deserializedContract, contractConfig.typesModule);

      onProgress?.({
        action: 'emit',
        kind: 'spanEnd',
        spanId: 'emit',
        outcome: 'ok',
      });

      return ok({
        storageHash: result.storageHash,
        ...ifDefined('executionHash', result.executionHash),
        profileHash: result.profileHash,
        contractJson: result.contractJson,
        contractDts: result.contractDts,
        ...sourceWarningsOf(warnings),
      });
    } catch (error) {
      onProgress?.({
        action: 'emit',
        kind: 'spanEnd',
        spanId: 'emit',
        outcome: 'error',
      });

      return notOk({
        code: 'EMIT_FAILED',
        summary: 'Failed to emit contract',
        why: error instanceof Error ? error.message : String(error),
        meta: undefined,
        ...sourceWarningsOf(warnings),
      });
    }
  }

  async renderContractDts(options: RenderContractDtsOptions): Promise<RenderContractDtsResult> {
    if (!options.typesModule) {
      throw errorContractTypesModuleMissing();
    }
    this.init();
    if (!this.familyInstance) {
      throw new InvariantError('Family instance was not initialized. This is a bug.');
    }

    let contract: Contract;
    const document = this.contractDocument(options.contract);
    try {
      contract = this.familyInstance.deserializeContract(document);
    } catch (error) {
      if (isReportedAsItself(error)) throw error;
      return notOk({
        code: 'CONTRACT_VALIDATION_FAILED',
        summary: 'Contract validation failed',
        why: error instanceof Error ? error.message : String(error),
        cause: error,
      });
    }
    const storageHashMismatch = this.storageHashMismatchOf(document, contract);
    if (storageHashMismatch !== undefined) {
      return notOk({
        code: 'CONTRACT_VALIDATION_FAILED',
        summary: 'Contract validation failed',
        why: `The recorded storage hash ${storageHashMismatch.recorded} is not the hash its storage gives, ${storageHashMismatch.computed}.`,
        storageHashMismatch,
      });
    }

    try {
      const { contractDts } = await this.emitArtifacts(contract, options.typesModule);
      return ok({ contractDts });
    } catch (error) {
      return notOk({
        code: 'RENDER_FAILED',
        summary: 'Failed to render contract types',
        why: error instanceof Error ? error.message : String(error),
        cause: error,
      });
    }
  }

  /** The recorded and computed storage hash of a contract read from a file, when its storage does not give the hash it records: the file was edited, holds a placeholder, or was written by another release's hash rules. */
  private storageHashMismatchOf(
    document: unknown,
    contract: Contract,
  ): { readonly recorded: string; readonly computed: string } | undefined {
    if (contract.storage === undefined) return undefined;
    const recorded = contract.storage.storageHash;
    const { storageHash: _recorded, ...storage } =
      blindCast<
        { readonly storage?: Record<string, unknown> },
        'the document is the contract JSON the family has just deserialized, so its storage is an object'
      >(document).storage ?? {};
    const computed = computeStorageHash({
      storage,
      normalizeStorage: this.options.target.contractSerializer.normalizeStorage,
    });
    return computed === recorded ? undefined : { recorded, computed };
  }

  private emitArtifacts(
    contract: Contract,
    typesModule: string,
  ): ReturnType<typeof emitContractArtifacts> {
    const familyInstance = this.familyInstance;
    if (!familyInstance) {
      throw new InvariantError('Family instance was not initialized. This is a bug.');
    }
    const { contractSerializer } = this.options.target;
    return emitContractArtifacts(contract, this.stack!, this.options.family.emission, {
      serializeContract: (c) => contractSerializer.serializeContract(c),
      deserializeContract: (json) => familyInstance.deserializeContract(json),
      typesModule,
      normalizeStorage: contractSerializer.normalizeStorage,
      ...ifDefined('supportsNamespaces', this.options.target.supportsNamespaces),
    });
  }
}
