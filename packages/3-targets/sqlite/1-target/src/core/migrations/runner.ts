import type { Contract, ContractSignatureRecord } from '@internal/contract/types';
import type {
  SqlControlFamilyInstance,
  SqlMigrationPlanContractInfo,
  SqlMigrationPlanOperation,
  SqlMigrationPlanOperationStep,
  SqlMigrationRunner,
  SqlMigrationRunnerExecuteOptions,
  SqlMigrationRunnerFailure,
  SqlMigrationRunnerResult,
  SqlMigrationRunnerSuccessValue,
} from '@internal/family-sql/control';
import {
  checkDatabasePoliciesHeld,
  convertedColumnOf,
  ensureNoSpaceDeclaresReservedName,
  fieldOfColumn,
  keepRowsEdit,
  prismaTablesMissingFailure,
  removalsOfMigration,
  requiredColumnsOfMigration,
  rowsHoldingValueFailure,
  rowsHoldingValueOf,
  rowsWithoutValueFailure,
  runnerFailure,
  runnerSuccess,
  unconvertedFieldOf,
  variantRowsNotMovedOf,
  variantRowsNotMovedSummary,
} from '@internal/family-sql/control';
import type {
  BlockingObject,
  FailedConversion,
  MigrationOperationPolicy,
  MigrationRunnerResult,
} from '@internal/framework-components/control';
import {
  APP_SPACE_ID,
  type DatabasePolicies,
  failedPostcheckWhy,
  failedPrecheckWhy,
  isPrismaContractSpace,
  type LeftoverSignature,
  schemaCheckWhy,
  withDatabaseUnchanged,
  withFailingSpace,
} from '@internal/framework-components/control';
import type { CapabilitiesByVersion } from '@internal/sql-contract/capability-providers';
import type { SqlControlDriverInstance, SqlStorage } from '@internal/sql-contract/types';
import { SqlConnectionError, SqlQueryError } from '@internal/sql-errors';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import type { Result } from '@internal/utils/result';
import { notOk, ok, okVoid } from '@internal/utils/result';
import { sqliteError } from '../errors';
import {
  PRISMA_TABLE_NAMES,
  PRISMA_TABLES_LOCATIONS,
  type PrismaTableName,
} from '../prisma-tables';
import { sqliteCapabilitiesByVersion } from '../server-version';
import { quoteIdentifier } from '../sql-utils';
import {
  dependentObjects,
  dependentsSummary,
  NAME_TAKEN_SQL,
  nameTakenSummary,
  TABLE_DEPENDENTS_SQL,
  tableDependentsOf,
  tableHoldsOnlyColumnsOf,
  tableNameTakenOf,
  UNEXPECTED_COLUMNS_SQL,
  type UnexpectedColumn,
  unexpectedColumnObjects,
  unexpectedColumnsSummary,
} from './blocking-objects';
import {
  ensureSqliteDatabaseProvidesCapabilities,
  sqliteDatabaseCapabilitiesNotProvidedHook,
} from './database-capabilities';
import { verifySqliteDatabaseSchema } from './diff-database-schema';
import { holdingStoredValue } from './operations/stored-values';
import { affinityStorageClasses, conversionCopyOf, rebuiltTableName } from './operations/tables';
import { variantRowsCondition } from './operations/variant-rows';
import type { SqlitePlanTargetDetails } from './planner-target-details';
import { readSqliteOperations } from './read-operations';
import { SQLITE_RESERVED_TABLES } from './reserved-tables';
import { sqliteMarkedRemoval, sqliteStoredValueCallClasses } from './stored-value-calls';
import {
  concernsViews,
  type DatabaseViews,
  listed,
  unreadableOf,
  type ViewsFailure,
  viewInError,
  viewsFailure,
  viewsWithReasons,
} from './unreadable-views';
import { VIEW_BLOCKS_A_CHANGE, VIEW_LEFT_BROKEN } from './view-advice';
import { declaredViewNamed } from './view-planning';

const NOT_NULL_VIOLATION_SQLSTATE = '23502';

/** Where a failed operation sits in its plan, and what the runner needs to name what blocked it. */
interface PlanPosition {
  readonly contract: Contract<SqlStorage>;
  readonly operationIndex: number;
  readonly operations: readonly SqlMigrationPlanOperation<SqlitePlanTargetDetails>[];
  readonly edges: readonly { readonly operationCount: number; readonly dirName: string }[];
  /** Whether the database was signed with another contract than the run goes to. */
  readonly signedWithOther: boolean;
  /** The database's views before the first operation, each with the reason why it can't be read, if it can't. Only for a run that has to do with views. */
  readonly viewsBefore: DatabaseViews | undefined;
}

/** What a run needs to notice the views it breaks: those the database had before the first space, and the spaces. Only for a run one of whose contracts declares a view. */
interface ViewsRun {
  readonly before: DatabaseViews;
  readonly spaces: readonly {
    readonly space: string;
    readonly contract: Contract<SqlStorage>;
    readonly edges: readonly { readonly dirName: string }[];
    readonly hasOperations: boolean;
    readonly signedWithOther: boolean;
  }[];
}

function migrationInWords(plan: PlanPosition): string | undefined {
  const directory = directoryOf(plan);
  return directory === undefined ? undefined : `migration "${directory}"`;
}

/** The directory of the migration that an operation is in; `undefined` for an operation `db init` or `db update` planned. */
function directoryOf({ edges, operationIndex }: PlanPosition): string | undefined {
  let end = 0;
  for (const { operationCount, dirName } of edges) {
    end += operationCount;
    if (operationIndex < end) return dirName === '' ? undefined : dirName;
  }
  return undefined;
}

/**
 * @param capabilitiesByVersion The table the runner checks the database against; tests pass one whose rows differ.
 */
export function createSqliteMigrationRunner(
  family: SqlControlFamilyInstance,
  capabilitiesByVersion: CapabilitiesByVersion = sqliteCapabilitiesByVersion,
): SqlMigrationRunner<SqlitePlanTargetDetails> {
  return new SqliteMigrationRunner(family, capabilitiesByVersion);
}

class SqliteMigrationRunner implements SqlMigrationRunner<SqlitePlanTargetDetails> {
  constructor(
    private readonly family: SqlControlFamilyInstance,
    private readonly capabilitiesByVersion: CapabilitiesByVersion,
  ) {}

  /**
   * Apply the plan against an already-open connection without managing
   * the transaction lifecycle. The caller ({@link SqliteMigrationRunner.execute})
   * owns BEGIN/COMMIT/ROLLBACK and any connection-level setup (FK pragma
   * toggle, FK integrity check). A run of several spaces passes the views the database had before
   * the first of them, and looks for the views it broke after the last.
   */
  async executeOnConnection(
    options: SqlMigrationRunnerExecuteOptions<SqlitePlanTargetDetails>,
    viewsBeforeRun?: DatabaseViews,
  ): Promise<SqlMigrationRunnerResult> {
    const driver = options.driver;
    if (options.space !== undefined && options.space !== options.plan.spaceId) {
      throw sqliteError(
        'MIGRATION.CONTRACT_SPACE_VIOLATION',
        `SqlMigrationRunner: options.space (${options.space}) does not match plan.spaceId (${options.plan.spaceId})`,
        { meta: { spaceId: options.space, planSpaceId: options.plan.spaceId } },
      );
    }
    const space = options.plan.spaceId;

    // Materialize any async ops before running checks or executing.
    const planOps = readSqliteOperations(await Promise.all(options.plan.operations), {
      space,
      migrations: options.migrationEdges,
    });

    const destinationCheck = this.ensurePlanMatchesDestinationContract(
      options.plan.destination,
      options.destinationContract,
    );
    if (!destinationCheck.ok) return destinationCheck;

    const policyCheck = this.enforcePolicyCompatibility(options.policy, planOps);
    if (!policyCheck.ok) return policyCheck;

    const existingSignature = await this.family.readSignature({ driver, space });
    if (!isPrismaContractSpace(space)) {
      const tablesCheck = await this.ensurePrismaTablesExist(driver);
      if (!tablesCheck.ok) return tablesCheck;
    }

    const signatureCheck = this.ensureSignatureCompatibility(existingSignature, options.plan);
    if (!signatureCheck.ok) return signatureCheck;

    const signatureAtDestination = this.signatureMatchesDestination(
      existingSignature,
      options.plan,
    );
    const isSelfEdge = options.plan.origin?.storageHash === options.plan.destination.storageHash;
    const skipOperations = signatureAtDestination && options.plan.origin != null && !isSelfEdge;

    const signedWithOther =
      existingSignature !== null &&
      existingSignature.storageHash !== options.plan.destination.storageHash;
    const viewsBefore =
      viewsBeforeRun ??
      (concernsViews(options.destinationContract, planOps)
        ? await viewsWithReasons(driver)
        : undefined);
    const positionOf = (operationIndex: number): PlanPosition => ({
      contract: options.destinationContract,
      operationIndex,
      operations: planOps,
      edges: options.migrationEdges,
      signedWithOther,
      viewsBefore,
    });

    let operationsExecuted: number;
    let executedOperations: readonly SqlMigrationPlanOperation<SqlitePlanTargetDetails>[];

    if (skipOperations) {
      operationsExecuted = 0;
      executedOperations = [];
    } else {
      const applyResult = await this.applyPlan(driver, options, planOps, positionOf);
      if (!applyResult.ok) return applyResult;
      operationsExecuted = applyResult.value.operationsExecuted;
      executedOperations = applyResult.value.executedOperations;
    }

    if (space === APP_SPACE_ID) {
      const schemaNode = await this.family.introspect({
        driver,
        contract: options.destinationContract,
      });
      const schemaVerifyResult = verifySqliteDatabaseSchema({
        contract: options.destinationContract,
        actualSchema: schemaNode,
        strict: options.strictVerification ?? true,
        frameworkComponents: options.frameworkComponents,
        databaseCapabilitiesNotProvided: sqliteDatabaseCapabilitiesNotProvidedHook(
          this.capabilitiesByVersion,
        ),
      });
      if (!schemaVerifyResult.ok) {
        return runnerFailure('MIGRATION.SCHEMA_VERIFY_FAILED', schemaVerifyResult.summary, {
          why: schemaCheckWhy(schemaVerifyResult.schema.issues),
          meta: { schemaIssues: schemaVerifyResult.schema.issues },
        });
      }
    }

    // Self-edge no-op detection: see Postgres runner for the rationale
    // (kept symmetric across both targets).
    const incomingInvariants = options.plan.providedInvariants;
    const existingInvariants = new Set(existingSignature?.invariants ?? []);
    const incomingIsSubsetOfExisting = incomingInvariants.every((id) => existingInvariants.has(id));
    const isSelfEdgeNoOp = isSelfEdge && operationsExecuted === 0 && incomingIsSubsetOfExisting;

    const onlyPolicies =
      operationsExecuted === 0 && signatureAtDestination && incomingIsSubsetOfExisting
        ? options.databasePolicies
        : undefined;
    if (onlyPolicies !== undefined) {
      await this.family.recordDatabasePolicies({ driver, policies: onlyPolicies });
    } else if (!isSelfEdgeNoOp || options.databasePolicies !== undefined) {
      const signatureResult = await this.upsertSignature(driver, options, existingSignature, space);
      if (!signatureResult.ok) return signatureResult;
    }
    if (!isSelfEdgeNoOp && onlyPolicies === undefined) {
      await this.recordLedgerEntries(driver, options, executedOperations);
    }

    return runnerSuccess({
      operationsPlanned: planOps.length,
      operationsExecuted,
    });
  }

  async execute(options: {
    readonly driver: SqlControlDriverInstance<string>;
    readonly perSpaceOptions: ReadonlyArray<
      SqlMigrationRunnerExecuteOptions<SqlitePlanTargetDetails>
    >;
    readonly expectedDatabasePolicies?: DatabasePolicies;
    readonly leftoverSignatures?: readonly LeftoverSignature[];
  }): Promise<MigrationRunnerResult> {
    const driver = options.driver;
    const perSpaceOptions = options.perSpaceOptions;

    if (perSpaceOptions.length === 0) {
      return ok({ perSpaceResults: [] });
    }
    ensureNoSpaceDeclaresReservedName(perSpaceOptions, SQLITE_RESERVED_TABLES);
    const capabilitiesCheck = await ensureSqliteDatabaseProvidesCapabilities(
      driver,
      perSpaceOptions,
      this.capabilitiesByVersion,
    );
    if (!capabilitiesCheck.ok) return capabilitiesCheck;

    // FK pragma toggle and the FK integrity check both span the outer
    // transaction: PRAGMA foreign_keys is a no-op inside a transaction, so the
    // toggle has to wrap BEGIN/COMMIT.
    const fkWasEnabled = await this.readForeignKeysEnabled(driver);
    if (fkWasEnabled) {
      await driver.query('PRAGMA foreign_keys = OFF');
    }

    let result: MigrationRunnerResult;
    try {
      result = await this.executeInTransaction(
        driver,
        perSpaceOptions,
        fkWasEnabled,
        options.expectedDatabasePolicies,
        options.leftoverSignatures ?? [],
      );
    } catch (error) {
      if (fkWasEnabled) await this.afterFailure(driver.query('PRAGMA foreign_keys = ON'));
      throw error;
    }
    if (fkWasEnabled) {
      const restore = driver.query('PRAGMA foreign_keys = ON');
      await (result.ok ? restore : this.afterFailure(restore));
    }
    return result;
  }

  private async executeInTransaction(
    driver: SqlControlDriverInstance<string>,
    perSpaceOptions: ReadonlyArray<SqlMigrationRunnerExecuteOptions<SqlitePlanTargetDetails>>,
    fkWasEnabled: boolean,
    expectedDatabasePolicies: DatabasePolicies | undefined,
    leftoverSignatures: readonly LeftoverSignature[],
  ): Promise<MigrationRunnerResult> {
    await this.beginExclusiveTransaction(driver);
    let result: MigrationRunnerResult;
    try {
      const policiesCheck =
        expectedDatabasePolicies === undefined
          ? okVoid()
          : await checkDatabasePoliciesHeld(this.family, driver, expectedDatabasePolicies);
      result = policiesCheck.ok
        ? await this.executeSpaces(driver, perSpaceOptions, fkWasEnabled, leftoverSignatures)
        : policiesCheck;
    } catch (error) {
      await this.afterFailure(this.rollbackTransaction(driver));
      throw error;
    }
    if (!result.ok) {
      await this.afterFailure(this.rollbackTransaction(driver));
      return notOk(withDatabaseUnchanged(result.failure, true));
    }
    try {
      await this.commitTransaction(driver);
    } catch (error) {
      await this.afterFailure(this.rollbackTransaction(driver));
      throw error;
    }
    return result;
  }

  // Cleanup that runs only after a failure, which is what the caller reports: cleanup that also
  // fails, for example on a closed database, must not replace it.
  private async afterFailure(cleanup: Promise<unknown>): Promise<void> {
    await cleanup.catch(() => undefined);
  }

  private async executeSpaces(
    driver: SqlControlDriverInstance<string>,
    perSpaceOptions: ReadonlyArray<SqlMigrationRunnerExecuteOptions<SqlitePlanTargetDetails>>,
    fkWasEnabled: boolean,
    leftoverSignatures: readonly LeftoverSignature[],
  ): Promise<MigrationRunnerResult> {
    const perSpaceResults: Array<{
      space: string;
      value: SqlMigrationRunnerSuccessValue;
    }> = [];
    let lastProcessedSpace: string | undefined;
    const viewsRun = await this.viewsRunOf(driver, perSpaceOptions);
    for (const spaceOptions of perSpaceOptions) {
      const space = spaceOptions.space ?? spaceOptions.plan.spaceId;
      const result = await this.executeOnConnection(
        { ...spaceOptions, driver, space },
        viewsRun?.before,
      );
      if (!result.ok) {
        // The check of the application's schema finds a broken view too, and says less about it.
        const broken =
          viewsRun !== undefined && result.failure.code === 'MIGRATION.SCHEMA_VERIFY_FAILED'
            ? await this.brokenViewsFailure(driver, viewsRun)
            : undefined;
        if (broken !== undefined) return notOk(broken);
        return notOk(withFailingSpace(result.failure, space));
      }
      perSpaceResults.push({ space, value: result.value });
      lastProcessedSpace = space;
    }

    const broken =
      viewsRun === undefined ? undefined : await this.brokenViewsFailure(driver, viewsRun);
    if (broken !== undefined) return notOk(broken);

    if (fkWasEnabled) {
      const fkIntegrityCheck = await this.verifyForeignKeyIntegrity(driver);
      if (!fkIntegrityCheck.ok) {
        // Post-loop integrity violations cannot be attributed to a
        // single per-space step (the cumulative effect of all
        // applied plans was needed to reveal the broken
        // reference). Surface the last successfully-applied space
        // so operators can investigate from the most recent
        // migration first.
        return notOk(
          withFailingSpace(fkIntegrityCheck.failure, lastProcessedSpace ?? APP_SPACE_ID),
        );
      }
    }
    const removedSignatures =
      leftoverSignatures.length === 0
        ? []
        : await this.family.removeLeftoverSignatures({ driver, signatures: leftoverSignatures });
    return ok({ perSpaceResults, removedSignatures });
  }

  private async readForeignKeysEnabled(
    driver: SqlMigrationRunnerExecuteOptions<SqlitePlanTargetDetails>['driver'],
  ): Promise<boolean> {
    const result = await driver.query<{ foreign_keys: number }>('PRAGMA foreign_keys');
    const row = result.rows[0];
    return row?.foreign_keys === 1;
  }

  private async verifyForeignKeyIntegrity(
    driver: SqlMigrationRunnerExecuteOptions<SqlitePlanTargetDetails>['driver'],
  ): Promise<Result<void, SqlMigrationRunnerFailure>> {
    const result = await driver.query<Record<string, unknown>>('PRAGMA foreign_key_check');
    if (result.rows.length === 0) {
      return okVoid();
    }
    return runnerFailure(
      'MIGRATION.FOREIGN_KEY_VIOLATION',
      `Foreign key integrity check failed after migration: ${result.rows.length} violation(s).`,
      {
        why: `PRAGMA foreign_key_check reported violations after the migration ran with foreign keys off: ${violatedReferences(result.rows)} rows that a recreate-table or deleteRows operation removed, and no cascade ran. Delete or change the referencing rows first.`,
        meta: { violations: result.rows },
      },
    );
  }

  private async applyPlan(
    driver: SqlMigrationRunnerExecuteOptions<SqlitePlanTargetDetails>['driver'],
    options: SqlMigrationRunnerExecuteOptions<SqlitePlanTargetDetails>,
    ops: readonly SqlMigrationPlanOperation<SqlitePlanTargetDetails>[],
    positionOf: (operationIndex: number) => PlanPosition,
  ): Promise<
    Result<
      {
        readonly operationsExecuted: number;
        readonly executedOperations: readonly SqlMigrationPlanOperation<SqlitePlanTargetDetails>[];
      },
      SqlMigrationRunnerFailure
    >
  > {
    const checks = options.executionChecks;
    const runPrechecks = checks?.prechecks !== false;
    const runPostchecks = checks?.postchecks !== false;
    const runIdempotency = checks?.idempotencyChecks !== false;

    let operationsExecuted = 0;
    const executedOperations: Array<SqlMigrationPlanOperation<SqlitePlanTargetDetails>> = [];

    for (const operation of ops) {
      options.callbacks?.onOperationStart?.(operation);
      try {
        if (runPostchecks && runIdempotency) {
          const postcheckAlreadySatisfied = await this.expectationsAreSatisfied(
            driver,
            operation.postcheck,
          );
          if (postcheckAlreadySatisfied) {
            executedOperations.push(this.createSkipRecord(operation));
            continue;
          }
        }

        if (runPrechecks) {
          const precheckResult = await this.runExpectationSteps(
            driver,
            operation.precheck,
            operation,
            'precheck',
            positionOf(ops.indexOf(operation)),
          );
          if (!precheckResult.ok) {
            return precheckResult;
          }
        }

        const executeResult = await this.runExecuteSteps(
          driver,
          operation.execute,
          operation,
          positionOf(ops.indexOf(operation)),
        );
        if (!executeResult.ok) {
          return executeResult;
        }

        if (runPostchecks) {
          const postcheckResult = await this.runExpectationSteps(
            driver,
            operation.postcheck,
            operation,
            'postcheck',
            positionOf(ops.indexOf(operation)),
          );
          if (!postcheckResult.ok) {
            return postcheckResult;
          }
        }

        executedOperations.push(operation);
        operationsExecuted += 1;
      } finally {
        options.callbacks?.onOperationComplete?.(operation);
      }
    }
    return ok({ operationsExecuted, executedOperations });
  }

  private async viewsRunOf(
    driver: SqlControlDriverInstance<string>,
    perSpaceOptions: readonly SqlMigrationRunnerExecuteOptions<SqlitePlanTargetDetails>[],
  ): Promise<ViewsRun | undefined> {
    if (
      !perSpaceOptions.some(({ destinationContract }) => concernsViews(destinationContract, []))
    ) {
      return undefined;
    }
    const spaces: ViewsRun['spaces'][number][] = [];
    for (const { plan, destinationContract, migrationEdges } of perSpaceOptions) {
      const signature = await this.family.readSignature({ driver, space: plan.spaceId });
      spaces.push({
        space: plan.spaceId,
        contract: destinationContract,
        edges: migrationEdges,
        hasOperations: plan.operations.length > 0,
        signedWithOther:
          signature !== null && signature.storageHash !== plan.destination.storageHash,
      });
    }
    return { before: await viewsWithReasons(driver), spaces };
  }

  /** The failure of a run after which a view that one of its contracts declares can't be read, unless it couldn't be read before: SQLite makes many changes that a view can't follow without an error. It is the failure of the first space that declares such a view, though another space may have broken it. */
  private async brokenViewsFailure(
    driver: SqlControlDriverInstance<string>,
    { before, spaces }: ViewsRun,
  ): Promise<ReturnType<typeof withFailingSpace> | undefined> {
    const unreadable = unreadableOf(await viewsWithReasons(driver)).filter(
      ({ name }) => before.get(name) === undefined,
    );
    for (const { space, contract, edges, signedWithOther } of spaces) {
      const broken = unreadable.filter(
        ({ name }) => declaredViewNamed(contract, name) !== undefined,
      );
      if (broken.length === 0) continue;
      // `db init` and `db update` plan the application's own changes, and only an extension's come from migrations.
      const ofMigrations = edges.some(({ dirName }) => dirName !== '');
      const isAlone = spaces.every((each) => each.space === space || !each.hasOperations);
      const [directory] = edges.map(({ dirName }) => dirName);
      const migration =
        isAlone && edges.length === 1 ? `migration "${directory}"` : 'the migration that breaks it';
      const reason = broken
        .map((view) => `${quoteIdentifier(view.name)}: ${view.reason}`)
        .join('; ');
      const { why, meta } = viewsFailure({
        names: broken.map(({ name }) => name),
        // The commands that change a database don't need the views of an extension, so those can be dropped by hand.
        contract: space === APP_SPACE_ID ? contract : undefined,
        viewsBefore: before,
        migration: ofMigrations ? migration : undefined,
        offerMigration: signedWithOther,
        step: 'the change that breaks it',
        whenAViewReadsAChange: VIEW_LEFT_BROKEN,
        reason,
      });
      const failure = runnerFailure(
        'MIGRATION.EXECUTION_FAILED',
        `The run leaves ${broken.length === 1 ? 'a view' : 'views'} that can't be read. ${reason}.`,
        {
          why: [
            why,
            ...(ofMigrations && 'dependentViews' in meta
              ? [
                  ...(isAlone ? [] : ["The migration that breaks it may be an extension's."]),
                  'If the SQL of the view itself is wrong, correct that instead.',
                ]
              : []),
          ].join(' '),
          meta,
        },
      );
      return failure.ok ? undefined : withFailingSpace(failure.failure, space);
    }
    return undefined;
  }

  /** The failure of a statement that SQLite refuses because of a view, in a run that has to do with views. The statement is undone and the transaction goes on, so the views that can't be read at this point are all that are in the way of a table's rebuild. */
  private async viewFailure(
    driver: SqlMigrationRunnerExecuteOptions<SqlitePlanTargetDetails>['driver'],
    error: unknown,
    operation: SqlMigrationPlanOperation<SqlitePlanTargetDetails>,
    plan: PlanPosition,
  ): Promise<{ readonly summary: string; readonly failure: ViewsFailure } | undefined> {
    const { viewsBefore } = plan;
    if (viewsBefore === undefined || !SqlQueryError.is(error)) return undefined;
    if (!error.message.startsWith('error in view ')) return undefined;
    const views = await viewsWithReasons(driver);
    const named = viewInError(error.message, views.keys());
    if (named === undefined) return undefined;
    const names = [...new Set([named.name, ...unreadableOf(views).map(({ name }) => name)])].sort();
    return {
      summary: `${operation.label} cannot run because of ${names.length === 1 ? 'view' : 'views'} ${listed(names.map(quoteIdentifier))}: ${named.reason}.`,
      failure: viewsFailure({
        names,
        contract: plan.contract,
        viewsBefore,
        migration: migrationInWords(plan),
        offerMigration: plan.signedWithOther,
        step: 'the one that fails',
        whenAViewReadsAChange: VIEW_BLOCKS_A_CHANGE,
        reason: error.message,
      }),
    };
  }

  private async ensurePrismaTablesExist(
    driver: SqlMigrationRunnerExecuteOptions<SqlitePlanTargetDetails>['driver'],
  ): Promise<Result<void, SqlMigrationRunnerFailure>> {
    const tables = Object.values(PRISMA_TABLE_NAMES);
    const found = await driver.query<{ readonly name: PrismaTableName }>(
      "SELECT value AS name FROM json_each(?1) WHERE lower(value) NOT IN (SELECT lower(name) FROM sqlite_master WHERE type = 'table')",
      [JSON.stringify(tables)],
    );
    const missing = found.rows.map((row) => row.name);
    if (missing.length === 0) return okVoid();
    return notOk(
      prismaTablesMissingFailure({
        missing,
        locations: PRISMA_TABLES_LOCATIONS,
        signatureLocation: this.family.signatureLocation,
      }),
    );
  }

  private async runExpectationSteps(
    driver: SqlMigrationRunnerExecuteOptions<SqlitePlanTargetDetails>['driver'],
    steps: readonly SqlMigrationPlanOperationStep[],
    operation: SqlMigrationPlanOperation<SqlitePlanTargetDetails>,
    phase: 'precheck' | 'postcheck',
    plan?: PlanPosition,
  ): Promise<Result<void, SqlMigrationRunnerFailure>> {
    for (const step of steps) {
      const result = await driver.query(step.sql, step.params ?? []);
      if (!this.stepResultIsTrue(result.rows)) {
        const code =
          phase === 'precheck' ? 'MIGRATION.PRECHECK_FAILED' : 'MIGRATION.POSTCHECK_FAILED';
        const notMoved = phase === 'precheck' ? variantRowsNotMovedOf(step) : undefined;
        if (notMoved !== undefined) {
          const counted = await driver.query<{ rows: number }>(
            `SELECT COUNT(*) AS rows FROM ${quoteIdentifier(notMoved.table)} WHERE ${variantRowsCondition(notMoved.rows)}`,
          );
          return runnerFailure(
            code,
            variantRowsNotMovedSummary(
              notMoved,
              Number(counted.rows[0]?.rows ?? 0),
              step.description,
            ),
            { meta: { variantRowsNotMoved: notMoved } },
          );
        }
        const field = plan === undefined ? undefined : unconvertedFieldOf(step, plan.contract);
        const converted = convertedColumnOf(step);
        const failedCheck = {
          operationId: operation.id,
          phase,
          description: step.description,
          ...ifDefined('expectation', step.expectation),
        };
        const blocking =
          phase === 'precheck' ? await this.blockingObjectsFailure(driver, step) : undefined;
        if (blocking !== undefined) {
          return runnerFailure(code, blocking.summary, {
            why: `Operation ${operation.id} failed during ${phase}: ${step.description}`,
            meta: { failedCheck, blockingObjects: blocking.objects },
          });
        }
        const holding =
          phase === 'precheck' && plan !== undefined
            ? await this.rowsHoldingValue(driver, step, operation, plan)
            : undefined;
        if (holding !== undefined) {
          return runnerFailure(code, holding.summary, {
            why: `Operation ${operation.id} failed during ${phase}: ${step.description}`,
            meta: { failedCheck, rowsHoldingValue: holding.reports },
          });
        }
        const unconverted =
          converted === undefined ? undefined : await this.unconvertedValueText(driver, converted);
        return runnerFailure(
          code,
          `Operation ${operation.id} failed during ${phase}: ${step.description}`,
          {
            ...ifDefined(
              'why',
              unconverted ??
                (phase === 'precheck'
                  ? failedPrecheckWhy(failedCheck)
                  : failedPostcheckWhy(failedCheck)),
            ),
            meta: {
              failedCheck,
              ...ifDefined(
                'failedTypeChange',
                field === undefined || plan === undefined || converted === undefined
                  ? undefined
                  : converted.by === 'conversion'
                    ? {
                        field,
                        by: 'conversion' as const,
                        reason: 'invalidResult' as const,
                        operationIndex: plan.operationIndex,
                      }
                    : {
                        field,
                        by: 'cast' as const,
                        reason: 'value' as const,
                        operationIndex: plan.operationIndex,
                      },
              ),
            },
          },
        );
      }
    }
    return okVoid();
  }

  /** The objects in the database a failed check of the first migration of the `_prisma` space names in its meta, with a summary that names them, as PostgreSQL's runner gives them. */
  private async blockingObjectsFailure(
    driver: SqlMigrationRunnerExecuteOptions<SqlitePlanTargetDetails>['driver'],
    step: SqlMigrationPlanOperationStep,
  ): Promise<
    { readonly summary: string; readonly objects: readonly BlockingObject[] } | undefined
  > {
    const dependedOn = tableDependentsOf(step);
    if (dependedOn !== undefined) {
      const { rows } = await driver.query<BlockingObject>(TABLE_DEPENDENTS_SQL, [dependedOn.table]);
      if (rows.length > 0) {
        return {
          summary: dependentsSummary(dependedOn.table, rows),
          objects: dependentObjects(rows),
        };
      }
    }
    const nameTaken = tableNameTakenOf(step);
    if (nameTaken !== undefined) {
      const { rows } = await driver.query<BlockingObject>(NAME_TAKEN_SQL, [nameTaken.table]);
      if (rows.length > 0) {
        return {
          summary: nameTakenSummary(nameTaken.table, rows),
          objects: dependentObjects(rows),
        };
      }
    }
    const holdsOnly = tableHoldsOnlyColumnsOf(step);
    if (holdsOnly !== undefined) {
      const { rows } = await driver.query<UnexpectedColumn>(UNEXPECTED_COLUMNS_SQL, [
        holdsOnly.table,
        JSON.stringify(holdsOnly.columns),
      ]);
      if (rows.length > 0) {
        return { summary: unexpectedColumnsSummary(rows), objects: unexpectedColumnObjects(rows) };
      }
    }
    return undefined;
  }

  /**
   * Counts the rows that hold the stored value a removal check guards, as `rowsHoldingValueMeta`
   * marks the check, then those of every other removal of its migration whose check fails. A count
   * of the failed check that fails leaves the failure without it.
   */
  private rowsHoldingValue(
    driver: SqlMigrationRunnerExecuteOptions<SqlitePlanTargetDetails>['driver'],
    step: SqlMigrationPlanOperationStep,
    operation: SqlMigrationPlanOperation<SqlitePlanTargetDetails>,
    plan: PlanPosition,
  ): ReturnType<typeof rowsHoldingValueFailure> {
    const mark = rowsHoldingValueOf(step);
    if (mark === undefined) return Promise.resolve(undefined);
    return rowsHoldingValueFailure({
      failed: { operation, operationIndex: plan.operationIndex, check: step, mark },
      others: removalsOfMigration(plan.operations, plan.edges, plan.operationIndex),
      checkFails: async ({ check }) =>
        !this.stepResultIsTrue((await driver.query(check.sql, check.params ?? [])).rows),
      count: async ({ mark: counted }) => {
        const holding = holdingStoredValue(counted.column, counted.storedValue, counted.path);
        const rows = await driver.query<{ rows: number }>(
          `SELECT COUNT(*) AS rows FROM ${quoteIdentifier(counted.table)} WHERE ${holding.condition}`,
          holding.params,
        );
        return Number(rows.rows[0]?.rows ?? 0);
      },
      keepDataEdit: ({ mark: kept }) =>
        keepRowsEdit(sqliteMarkedRemoval(kept), kept, sqliteStoredValueCallClasses),
    });
  }

  /** Names the first value of a retyped column that kept a storage class its new type does not hold. */
  private async unconvertedValueText(
    driver: SqlMigrationRunnerExecuteOptions<SqlitePlanTargetDetails>['driver'],
    cast: { readonly table: string; readonly column: string },
  ): Promise<string | undefined> {
    const declared = await driver.query<{ type: string }>(
      'SELECT type FROM pragma_table_info(?) WHERE name = ?',
      [cast.table, cast.column],
    );
    const typeSql = declared.rows[0]?.type;
    if (typeSql === undefined) return undefined;
    const column = quoteIdentifier(cast.column);
    const classes = ['null', ...affinityStorageClasses(typeSql)];
    const found = await driver.query<{ value: string; storageClass: string }>(
      `SELECT quote(${column}) AS value, typeof(${column}) AS storageClass FROM ${quoteIdentifier(cast.table)} WHERE typeof(${column}) NOT IN (${classes.map(() => '?').join(', ')}) LIMIT 1`,
      classes,
    );
    const row = found.rows[0];
    if (row === undefined) return undefined;
    const value = row.value.length > 40 ? `${row.value.slice(0, 40)}…` : row.value;
    return `The value ${value} of column "${cast.column}" on "${cast.table}" is still stored as ${row.storageClass}, which ${typeSql} cannot hold.`;
  }

  private async runExecuteSteps(
    driver: SqlMigrationRunnerExecuteOptions<SqlitePlanTargetDetails>['driver'],
    steps: readonly SqlMigrationPlanOperationStep[],
    operation: SqlMigrationPlanOperation<SqlitePlanTargetDetails>,
    plan: PlanPosition,
  ): Promise<Result<void, SqlMigrationRunnerFailure>> {
    for (const step of steps) {
      try {
        await driver.query(step.sql, step.params ?? []);
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        const failed = `Operation ${operation.id} failed during execution: ${step.description}`;
        if (SqlConnectionError.is(error)) {
          // A transient connection error (a busy or locked database) leaves the connection open.
          return runnerFailure('MIGRATION.EXECUTION_FAILED', failed, {
            why: message,
            meta: {
              operationId: operation.id,
              stepDescription: step.description,
              sql: step.sql,
              connectionLost: error.transient === false,
              transient: error.transient,
            },
          });
        }
        const view = await this.viewFailure(driver, error, operation, plan);
        if (view !== undefined) {
          return runnerFailure('MIGRATION.EXECUTION_FAILED', view.summary, {
            why: view.failure.why,
            meta: {
              ...view.failure.meta,
              operationId: operation.id,
              stepDescription: step.description,
              sql: step.sql,
              detail: message,
            },
          });
        }
        const rowsWithoutValue = await this.rowsWithoutValue(driver, error, plan);
        const failedConversion =
          rowsWithoutValue === undefined
            ? await this.failedConversion(driver, step, error, plan)
            : undefined;
        return runnerFailure('MIGRATION.EXECUTION_FAILED', rowsWithoutValue?.summary ?? failed, {
          why: rowsWithoutValue === undefined ? message : `${failed}: ${message}`,
          meta: {
            operationId: operation.id,
            stepDescription: step.description,
            sql: step.sql,
            ...ifDefined('rowsWithoutValue', rowsWithoutValue?.reports),
            ...ifDefined('failedTypeChange', failedConversion),
          },
        });
      }
    }
    return okVoid();
  }

  /**
   * The conversion that failed, when the failed step is the copy of a rebuild that converts columns
   * and there is evidence for it: a copy expression that fails on its own has an error in its
   * expression, and a constraint of the new table that names a converted column was broken by a
   * value the conversion produced. Any other failure of the copy is not the conversion's.
   */
  private async failedConversion(
    driver: SqlMigrationRunnerExecuteOptions<SqlitePlanTargetDetails>['driver'],
    step: SqlMigrationPlanOperationStep,
    error: unknown,
    plan: PlanPosition,
  ): Promise<FailedConversion | undefined> {
    const copy = conversionCopyOf(step);
    if (copy === undefined) return undefined;
    const columns = Object.keys(copy.expressions);
    const failed = async (column: string): Promise<boolean> => {
      try {
        await driver.query(
          `SELECT ${copy.expressions[column]} FROM ${quoteIdentifier(copy.table)}`,
        );
        return false;
      } catch {
        return true;
      }
    };
    for (const column of columns) {
      if (await failed(column)) {
        return this.conversionOf(plan, copy.table, column, 'expressionError');
      }
    }
    const constrainedList = SqlQueryError.is(error) ? error.constraint : undefined;
    if (constrainedList === undefined) return undefined;
    const constrained = new Set(constrainedList.split(', '));
    const column = columns.find((name) =>
      constrained.has(`${rebuiltTableName(copy.table)}.${name}`),
    );
    return column === undefined
      ? undefined
      : this.conversionOf(plan, copy.table, column, 'invalidResult');
  }

  private conversionOf(
    plan: PlanPosition,
    table: string,
    column: string,
    reason: FailedConversion['reason'],
  ): FailedConversion | undefined {
    const field = fieldOfColumn(plan.contract, table, column);
    return field === undefined
      ? undefined
      : { field, by: 'conversion', reason, operationIndex: plan.operationIndex };
  }

  /**
   * The rows a table rebuild found no value for, when its copy failed on a NOT NULL column of the
   * new table: the columns the rebuild's postchecks mark as becoming required are counted, the
   * rebuild's own first, then those of every other operation of its migration.
   */
  private rowsWithoutValue(
    driver: SqlMigrationRunnerExecuteOptions<SqlitePlanTargetDetails>['driver'],
    error: unknown,
    plan: PlanPosition,
  ): ReturnType<typeof rowsWithoutValueFailure> {
    if (!(SqlQueryError.is(error) && error.sqlState === NOT_NULL_VIOLATION_SQLSTATE)) {
      return Promise.resolve(undefined);
    }
    const marks = requiredColumnsOfMigration(plan.operations, plan.edges, plan.operationIndex);
    return rowsWithoutValueFailure({
      failed: marks.filter((mark) => mark.operationIndex === plan.operationIndex),
      others: marks,
      count: async ({ required }) => {
        const where =
          required.reason !== 'newField'
            ? ` WHERE ${quoteIdentifier(required.column)} IS NULL`
            : '';
        const counted = await driver.query<{ rows: number }>(
          `SELECT COUNT(*) AS rows FROM ${quoteIdentifier(required.table)}${where}`,
        );
        return counted.rows[0]?.rows ?? 0;
      },
      contract: plan.contract,
    });
  }

  private stepResultIsTrue(rows: readonly Record<string, unknown>[]): boolean {
    if (!rows || rows.length === 0) {
      return false;
    }
    const firstRow = rows[0];
    const firstValue = firstRow ? Object.values(firstRow)[0] : undefined;
    if (typeof firstValue === 'number') {
      return firstValue !== 0;
    }
    if (typeof firstValue === 'boolean') {
      return firstValue;
    }
    if (typeof firstValue === 'string') {
      const lower = firstValue.toLowerCase();
      if (lower === 'true' || lower === '1') return true;
      if (lower === 'false' || lower === '0') return false;
      return firstValue.length > 0;
    }
    return Boolean(firstValue);
  }

  private async expectationsAreSatisfied(
    driver: SqlMigrationRunnerExecuteOptions<SqlitePlanTargetDetails>['driver'],
    steps: readonly SqlMigrationPlanOperationStep[],
  ): Promise<boolean> {
    if (steps.length === 0) {
      return false;
    }
    for (const step of steps) {
      const result = await driver.query(step.sql, step.params ?? []);
      if (!this.stepResultIsTrue(result.rows)) {
        return false;
      }
    }
    return true;
  }

  private createSkipRecord(
    operation: SqlMigrationPlanOperation<SqlitePlanTargetDetails>,
  ): SqlMigrationPlanOperation<SqlitePlanTargetDetails> {
    return Object.freeze({
      id: operation.id,
      label: operation.label,
      ...ifDefined('summary', operation.summary),
      operationClass: operation.operationClass,
      target: operation.target,
      precheck: Object.freeze([]),
      execute: Object.freeze([]),
      postcheck: Object.freeze([...operation.postcheck]),
      meta: Object.freeze({
        ...(operation.meta ?? {}),
        runner: Object.freeze({ skipped: true, reason: 'postcheck_pre_satisfied' }),
      }),
    });
  }

  private signatureMatchesDestination(
    signature: ContractSignatureRecord | null,
    plan: SqlMigrationRunnerExecuteOptions<SqlitePlanTargetDetails>['plan'],
  ): boolean {
    if (!signature) return false;
    if (signature.storageHash !== plan.destination.storageHash) return false;
    if (plan.destination.profileHash && signature.profileHash !== plan.destination.profileHash) {
      return false;
    }
    return true;
  }

  private enforcePolicyCompatibility(
    policy: MigrationOperationPolicy,
    operations: readonly SqlMigrationPlanOperation<SqlitePlanTargetDetails>[],
  ): Result<void, SqlMigrationRunnerFailure> {
    const allowedClasses = new Set(policy.allowedOperationClasses);
    for (const operation of operations) {
      if (!allowedClasses.has(operation.operationClass)) {
        return runnerFailure(
          'MIGRATION.POLICY_VIOLATION',
          `Operation ${operation.id} has class "${operation.operationClass}" which is not allowed by policy.`,
          {
            why: `Policy only allows: ${policy.allowedOperationClasses.join(', ')}.`,
            meta: {
              operationId: operation.id,
              operationClass: operation.operationClass,
              allowedClasses: policy.allowedOperationClasses,
            },
          },
        );
      }
    }
    return okVoid();
  }

  private ensureSignatureCompatibility(
    signature: ContractSignatureRecord | null,
    plan: SqlMigrationRunnerExecuteOptions<SqlitePlanTargetDetails>['plan'],
  ): Result<void, SqlMigrationRunnerFailure> {
    const origin = plan.origin ?? null;
    if (!origin) {
      return okVoid();
    }
    if (!signature) {
      return runnerFailure(
        'MIGRATION.SIGNATURE_ORIGIN_MISMATCH',
        `Missing contract signature: expected origin storage hash ${origin.storageHash}.`,
        { meta: { expectedOriginStorageHash: origin.storageHash } },
      );
    }
    if (signature.storageHash !== origin.storageHash) {
      return runnerFailure(
        'MIGRATION.SIGNATURE_ORIGIN_MISMATCH',
        `Existing contract signature (${signature.storageHash}) does not match plan origin (${origin.storageHash}).`,
        {
          meta: {
            signature: { storageHash: signature.storageHash },
            expectedOriginStorageHash: origin.storageHash,
          },
        },
      );
    }
    if (origin.profileHash && signature.profileHash !== origin.profileHash) {
      return runnerFailure(
        'MIGRATION.SIGNATURE_ORIGIN_MISMATCH',
        `Existing contract signature profile hash (${signature.profileHash}) does not match plan origin profile hash (${origin.profileHash}).`,
        {
          meta: {
            signature: { storageHash: signature.storageHash, profileHash: signature.profileHash },
            expectedOriginProfileHash: origin.profileHash,
          },
        },
      );
    }
    return okVoid();
  }

  private ensurePlanMatchesDestinationContract(
    destination: SqlMigrationPlanContractInfo,
    contract: SqlMigrationRunnerExecuteOptions<SqlitePlanTargetDetails>['destinationContract'],
  ): Result<void, SqlMigrationRunnerFailure> {
    if (destination.storageHash !== contract.storage.storageHash) {
      return runnerFailure(
        'MIGRATION.DESTINATION_CONTRACT_MISMATCH',
        `Plan destination storage hash (${destination.storageHash}) does not match provided contract storage hash (${contract.storage.storageHash}).`,
        {
          meta: {
            planStorageHash: destination.storageHash,
            contractStorageHash: contract.storage.storageHash,
          },
        },
      );
    }
    if (
      destination.profileHash &&
      contract.profileHash &&
      destination.profileHash !== contract.profileHash
    ) {
      return runnerFailure(
        'MIGRATION.DESTINATION_CONTRACT_MISMATCH',
        `Plan destination profile hash (${destination.profileHash}) does not match provided contract profile hash (${contract.profileHash}).`,
        {
          meta: {
            planProfileHash: destination.profileHash,
            contractProfileHash: contract.profileHash,
          },
        },
      );
    }
    return okVoid();
  }

  private async upsertSignature(
    driver: SqlMigrationRunnerExecuteOptions<SqlitePlanTargetDetails>['driver'],
    options: SqlMigrationRunnerExecuteOptions<SqlitePlanTargetDetails>,
    existingSignature: ContractSignatureRecord | null,
    space: string,
  ): Promise<Result<void, SqlMigrationRunnerFailure>> {
    // Pass the plan's incoming invariants verbatim; `updateSignature` unions them
    // with the stored set (TS-side, dialect-uniform) under the runner's
    // BEGIN EXCLUSIVE — no client-side pre-merge here, so there is no
    // double-merge with the SPI's internal accumulate-dedupe.
    const destination = {
      storageHash: options.plan.destination.storageHash,
      profileHash:
        options.plan.destination.profileHash ??
        options.destinationContract.profileHash ??
        options.plan.destination.storageHash,
      invariants: options.plan.providedInvariants ?? [],
      ...ifDefined('databasePolicies', options.databasePolicies),
    };
    if (!existingSignature) {
      await this.family.initSignature({ driver, space, destination });
      return okVoid();
    }
    const updated = await this.family.updateSignature({
      driver,
      space,
      expectedFrom: existingSignature.storageHash,
      destination,
    });
    if (!updated) {
      const found = await this.family.readSignature({ driver, space });
      return runnerFailure(
        'MIGRATION.CONCURRENT_CHANGE',
        'The contract signature was modified by another process during migration execution.',
        {
          meta: {
            reason: 'storageHash',
            spaceId: space,
            expectedStorageHash: existingSignature.storageHash,
            foundStorageHash: found?.storageHash ?? null,
            destinationStorageHash: options.plan.destination.storageHash,
          },
        },
      );
    }
    return okVoid();
  }

  private async recordLedgerEntries(
    driver: SqlMigrationRunnerExecuteOptions<SqlitePlanTargetDetails>['driver'],
    options: SqlMigrationRunnerExecuteOptions<SqlitePlanTargetDetails>,
    executedOperations: readonly SqlMigrationPlanOperation<SqlitePlanTargetDetails>[],
  ): Promise<void> {
    const plan = options.plan;
    const space = plan.spaceId;
    const edges = options.migrationEdges;
    const totalEdgeOps = edges.reduce((sum, edge) => sum + edge.operationCount, 0);
    if (totalEdgeOps !== plan.operations.length) {
      throw new InvariantError(
        `Ledger write: plan.operations length (${plan.operations.length}) does not match sum of migrationEdges operationCount (${totalEdgeOps})`,
      );
    }
    // The ledger records the operations as executed — idempotency-skipped ops
    // are substituted with skip records (empty `execute`) by `applyPlan`, so the
    // journal reflects what actually ran rather than the raw plan.
    let offset = 0;
    for (const edge of edges) {
      const edgeOps = executedOperations.slice(offset, offset + edge.operationCount);
      offset += edge.operationCount;
      await this.family.writeLedgerEntry({
        driver,
        space,
        entry: {
          edgeId: `${edge.from}->${edge.to}`,
          from: edge.from,
          to: edge.to,
          migrationName: edge.dirName,
          migrationHash: edge.migrationHash,
          operations: edgeOps,
          destinationContractJson: edge.destinationContractJson,
        },
      });
    }
  }

  private async beginExclusiveTransaction(
    driver: SqlMigrationRunnerExecuteOptions<SqlitePlanTargetDetails>['driver'],
  ): Promise<void> {
    await driver.query('BEGIN EXCLUSIVE');
  }

  private async commitTransaction(
    driver: SqlMigrationRunnerExecuteOptions<SqlitePlanTargetDetails>['driver'],
  ): Promise<void> {
    await driver.query('COMMIT');
  }

  private async rollbackTransaction(
    driver: SqlMigrationRunnerExecuteOptions<SqlitePlanTargetDetails>['driver'],
  ): Promise<void> {
    await driver.query('ROLLBACK');
  }
}

/** The rows `PRAGMA foreign_key_check` reports, as how many rows of each table reference rows of another. */
function violatedReferences(rows: readonly Record<string, unknown>[]): string {
  const counts = new Map<string, { table: string; parent: string; rows: number }>();
  for (const row of rows) {
    const table = String(row['table']);
    const parent = String(row['parent']);
    const key = JSON.stringify([table, parent]);
    const counted = counts.get(key) ?? { table, parent, rows: 0 };
    counts.set(key, { ...counted, rows: counted.rows + 1 });
  }
  return [...counts.values()]
    .map(
      ({ table, parent, rows: count }) =>
        `${count} ${count === 1 ? 'row' : 'rows'} of "${table}" ${count === 1 ? 'references' : 'reference'} "${parent}"`,
    )
    .join(', ');
}
