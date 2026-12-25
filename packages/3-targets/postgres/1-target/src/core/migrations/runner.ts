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
  checkSpacesDatabaseCapabilities,
  contractViewNamesByNamespace,
  convertedColumnOf,
  declaredViewsBlockAdvice,
  ensureNoSpaceDeclaresReservedName,
  keepRowsEdit,
  prismaTablesMissingFailure,
  type RequiredColumn,
  removalsOfMigration,
  requiredColumnOf,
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
  FailedTypeChange,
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
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import type { Result } from '@internal/utils/result';
import { notOk, ok, okVoid } from '@internal/utils/result';
import { postgresDatabaseCapabilitiesNotProvided } from '../database-capabilities-not-provided';
import { postgresError } from '../errors';
import {
  PRISMA_TABLE_NAMES,
  PRISMA_TABLES_LOCATIONS,
  type PrismaTableName,
  prismaTableLocation,
  qualifiedPrismaTable,
} from '../prisma-tables';
import { postgresCapabilitiesByVersion } from '../server-version';
import { readPostgresServerVersionNumber } from '../server-version-number';
import { CONTROL_PLANE_LC_MONETARY, quoteIdentifier } from '../sql-utils';
import { declaresViewIn } from './declared-view';
import {
  DEPENDENT_OBJECTS_STILL_EXIST,
  declaredViewsAmong,
  dependentsOf,
  dependentsSummary,
  FEATURE_NOT_SUPPORTED,
  TABLE_DEPENDENTS_SQL,
  tableDependentsOf,
  VISIBLE_VIEWS_SQL,
  type VisibleView,
} from './dependent-objects';
import { holdingStoredValue } from './operations/stored-values';
import { qualifyTableName, variantRowsCondition } from './planner-sql-checks';
import type { PostgresPlanTargetDetails } from './planner-target-details';
import { readPostgresOperations } from './read-operations';
import { POSTGRES_RESERVED_SCHEMAS } from './reserved-schemas';
import { resolveDdlSchemaForNamespaceStorage } from './resolve-ddl-schema';
import { CHECK_VIOLATION, rowsFailingCheckOf } from './rows-failing-check';
import {
  listed,
  SCHEMA_OBJECTS_SQL,
  schemaBlockingObjects,
  schemaContentsOf,
  schemaHoldsOnlyOf,
  schemaObjectsSummary,
  UNEXPECTED_SCHEMA_OBJECTS_SQL,
  unexpectedObjectsSummary,
  unexpectedSchemaObjectsParams,
} from './schema-contents';
import { schemaCreationRefusedWhy } from './schema-creation-refused';
import { SIGNATURE_LOCK_KEY, SIGNATURE_LOCK_SQL } from './signature-lock';
import { postgresMarkedRemoval, postgresStoredValueCallClasses } from './stored-value-calls';
import {
  tableHoldsOnlyColumnsOf,
  UNEXPECTED_COLUMNS_SQL,
  type UnexpectedColumn,
  unexpectedColumnsParams,
  unexpectedColumnsSummary,
} from './table-columns';
import { POSTGRES_VIEW_TEXTS } from './view-advice';

interface ApplyPlanSuccessValue {
  readonly operationsExecuted: number;
  readonly executedOperations: readonly SqlMigrationPlanOperation<PostgresPlanTargetDetails>[];
}

/**
 * Deep clones and freezes a record object to prevent mutation.
 * Recursively clones nested objects and arrays to ensure complete isolation.
 */
function cloneAndFreezeRecord<T extends Record<string, unknown>>(value: T): T {
  const cloned: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value)) {
    if (val === null || val === undefined) {
      cloned[key] = val;
    } else if (Array.isArray(val)) {
      cloned[key] = Object.freeze([...val]);
    } else if (typeof val === 'object') {
      cloned[key] = cloneAndFreezeRecord(
        blindCast<
          Record<string, unknown>,
          'recursive clone only recurses into plain record-shaped values'
        >(val),
      );
    } else {
      cloned[key] = val;
    }
  }
  return blindCast<T, 'cloned record preserves the key/value shape of the input record'>(
    Object.freeze(cloned),
  );
}

/** Where a failed operation sits in its plan, and what the runner needs to name what blocked it. */
interface PlanPosition {
  readonly contract: Contract<SqlStorage>;
  readonly operationIndex: number;
  readonly operations: readonly SqlMigrationPlanOperation<PostgresPlanTargetDetails>[];
  readonly edges: readonly { readonly operationCount: number; readonly dirName: string }[];
  /** Whether the database was signed with another contract than the run goes to. */
  readonly signedWithOther: boolean;
  /** The contracts this run brings the database to, the last one first, that declare a view. */
  readonly contractsWithViews: readonly Contract<SqlStorage>[];
  /** The views the session finds without a schema as the operation starts; read only when one of those contracts declares one. */
  readonly visibleViews: readonly VisibleView[];
}

/**
 * A view can leave the contract in a later migration of the same run, so the contract of every migration counts, and the destination first. An edge holds its contract as JSON, which has the entries this reads.
 */
function contractsWithViews({
  destinationContract,
  migrationEdges,
}: Pick<
  SqlMigrationRunnerExecuteOptions<PostgresPlanTargetDetails>,
  'destinationContract' | 'migrationEdges'
>): readonly Contract<SqlStorage>[] {
  const ofEdges = [...migrationEdges]
    .reverse()
    .map(({ destinationContractJson }) => destinationContractJson)
    .filter((json) =>
      [...contractViewNamesByNamespace(json).values()].some((names) => names.length > 0),
    )
    .map((json) =>
      blindCast<
        Contract<SqlStorage>,
        'the recorded contract of a migration, whose views were read'
      >(json),
    );
  const [destination] = Object.keys(destinationContract.storage.namespaces).filter((id) =>
    declaresViewIn(
      destinationContract,
      resolveDdlSchemaForNamespaceStorage(destinationContract.storage, id),
    ),
  );
  return destination === undefined ? ofEdges : [destinationContract, ...ofEdges];
}

function migrationInWords(plan: PlanPosition): string | undefined {
  const directory = directoryOf(plan);
  return directory === undefined ? undefined : `migration "${directory}"`;
}

/** The directory of the migration that the failing operation is in; `undefined` for an operation `db init` or `db update` planned. */
function directoryOf({ edges, operationIndex }: PlanPosition): string | undefined {
  let end = 0;
  for (const { operationCount, dirName } of edges) {
    end += operationCount;
    if (operationIndex < end) return dirName === '' ? undefined : dirName;
  }
  return undefined;
}

/**
 * SQLSTATE classes of failures that come from the connection or the server, not from the SQL a step
 * runs: connection exceptions, transaction rollbacks, resources, operator intervention, system and
 * internal errors.
 */
const NOT_THE_STEPS_SQL = ['08', '40', '53', '57', '58', 'XX'];

/**
 * The type change a failed step carries out. For the database's cast, a data exception (class 22)
 * is a value it could not convert, and 42846 (`cannot_coerce`) a pair of types with no cast. For
 * the migration's own conversion, every error of the step's SQL is the conversion's: a data
 * exception is a value, an integrity violation (class 23) a value the new type cannot hold, and
 * anything else an error in its expression.
 */
function failedTypeChangeOf(
  step: SqlMigrationPlanOperationStep,
  sqlState: string | undefined,
  plan: { readonly contract: Contract<SqlStorage>; readonly operationIndex: number },
): FailedTypeChange | undefined {
  const converted = convertedColumnOf(step);
  const field = unconvertedFieldOf(step, plan.contract);
  if (converted === undefined || field === undefined || sqlState === undefined) return undefined;
  const { operationIndex } = plan;
  if (converted.by === 'conversion') {
    if (NOT_THE_STEPS_SQL.some((sqlClass) => sqlState.startsWith(sqlClass))) return undefined;
    const reason = sqlState.startsWith('22')
      ? 'value'
      : sqlState.startsWith('23')
        ? 'invalidResult'
        : 'expressionError';
    return { field, by: 'conversion', reason, operationIndex };
  }
  const reason = sqlState === '42846' ? 'noCast' : sqlState.startsWith('22') ? 'value' : undefined;
  return reason === undefined ? undefined : { field, by: 'cast', reason, operationIndex };
}

/** Sets `lc_monetary` for the rest of the current transaction only; {@link CONTROL_PLANE_LC_MONETARY} says why the runner sets it. */
const SET_LOCAL_LC_MONETARY_SQL = "SELECT set_config('lc_monetary', $1, true)";

/**
 * @param capabilitiesByVersion The table the runner checks the database against; tests pass one whose rows differ.
 */
export function createPostgresMigrationRunner(
  family: SqlControlFamilyInstance,
  capabilitiesByVersion: CapabilitiesByVersion = postgresCapabilitiesByVersion,
): SqlMigrationRunner<PostgresPlanTargetDetails> {
  return new PostgresMigrationRunner(family, capabilitiesByVersion);
}

class PostgresMigrationRunner implements SqlMigrationRunner<PostgresPlanTargetDetails> {
  constructor(
    private readonly family: SqlControlFamilyInstance,
    private readonly capabilitiesByVersion: CapabilitiesByVersion,
  ) {}

  /**
   * Body of the migration runner without transaction management. The
   * caller ({@link PostgresMigrationRunner.execute}) owns the
   * `BEGIN`/`COMMIT`/`ROLLBACK` lifecycle, and checks the database's capabilities for every space before it calls this; a direct caller must do the same.
   */
  async executeOnConnection(
    options: SqlMigrationRunnerExecuteOptions<PostgresPlanTargetDetails>,
  ): Promise<SqlMigrationRunnerResult> {
    const driver = options.driver;
    if (options.space !== undefined && options.space !== options.plan.spaceId) {
      throw postgresError(
        'MIGRATION.CONTRACT_SPACE_VIOLATION',
        `SqlMigrationRunner: options.space (${options.space}) does not match plan.spaceId (${options.plan.spaceId})`,
        { meta: { spaceId: options.space, planSpaceId: options.plan.spaceId } },
      );
    }
    const space = options.plan.spaceId;

    // Materialize any async ops before running checks or executing.
    const planOps = readPostgresOperations(await Promise.all(options.plan.operations), {
      space,
      migrations: options.migrationEdges,
    });

    // Static checks (idempotent — safe to run again when the caller is
    // `execute(...)` because the cost is a single object comparison).
    const destinationCheck = this.ensurePlanMatchesDestinationContract(
      options.plan.destination,
      options.destinationContract,
    );
    if (!destinationCheck.ok) return destinationCheck;

    const policyCheck = this.enforcePolicyCompatibility(options.policy, planOps);
    if (!policyCheck.ok) return policyCheck;

    await this.readMoneyLiteralsInCents(driver);
    await this.acquireLock(driver);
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
    let applyValue: ApplyPlanSuccessValue;

    if (skipOperations) {
      applyValue = { operationsExecuted: 0, executedOperations: [] };
    } else {
      const applyResult = await this.applyPlan(
        driver,
        options,
        planOps,
        existingSignature !== null && !signatureAtDestination,
      );
      if (!applyResult.ok) return applyResult;
      applyValue = applyResult.value;
    }

    // Verify the schema on app-space only: extension spaces don't own
    // user-facing tables, so verifying the destination contract against the
    // database would flag every app-space table as "extra". Delegates to the
    // family `verifySchema` — the same comparison the CLI verify runs.
    if (space === APP_SPACE_ID) {
      const schemaNode = await this.family.introspect({
        driver,
        contract: options.destinationContract,
      });
      const schemaVerifyResult = this.family.verifySchema({
        contract: options.destinationContract,
        schema: schemaNode,
        strict: options.strictVerification ?? true,
        frameworkComponents: options.frameworkComponents,
      });
      if (!schemaVerifyResult.ok) {
        return runnerFailure('MIGRATION.SCHEMA_VERIFY_FAILED', schemaVerifyResult.summary, {
          why: schemaCheckWhy(schemaVerifyResult.schema.issues),
          meta: { schemaIssues: schemaVerifyResult.schema.issues },
        });
      }
    }

    const incomingInvariants = options.plan.providedInvariants ?? [];
    const existingInvariants = new Set(existingSignature?.invariants ?? []);
    const incomingIsSubsetOfExisting = incomingInvariants.every((id) => existingInvariants.has(id));
    const isSelfEdgeNoOp =
      isSelfEdge && applyValue.operationsExecuted === 0 && incomingIsSubsetOfExisting;

    const onlyPolicies =
      applyValue.operationsExecuted === 0 && signatureAtDestination && incomingIsSubsetOfExisting
        ? options.databasePolicies
        : undefined;
    if (onlyPolicies !== undefined) {
      await this.family.recordDatabasePolicies({ driver, policies: onlyPolicies });
    } else if (!isSelfEdgeNoOp) {
      const signatureResult = await this.upsertSignature(driver, options, existingSignature, space);
      if (!signatureResult.ok) return signatureResult;
    }
    if (!isSelfEdgeNoOp && onlyPolicies === undefined) {
      await this.recordLedgerEntries(
        driver,
        options,
        applyValue.executedOperations,
        planOps.length,
      );
    }

    return runnerSuccess({
      operationsPlanned: planOps.length,
      operationsExecuted: applyValue.operationsExecuted,
    });
  }

  async execute(options: {
    readonly driver: SqlControlDriverInstance<string>;
    readonly perSpaceOptions: ReadonlyArray<
      SqlMigrationRunnerExecuteOptions<PostgresPlanTargetDetails>
    >;
    readonly expectedDatabasePolicies?: DatabasePolicies;
    readonly leftoverSignatures?: readonly LeftoverSignature[];
  }): Promise<MigrationRunnerResult> {
    const driver = options.driver;
    const perSpaceOptions = options.perSpaceOptions;

    if (perSpaceOptions.length === 0) {
      return ok({ perSpaceResults: [] });
    }

    await this.beginTransaction(driver);
    let result: MigrationRunnerResult;
    try {
      result = await this.executeSpaces(
        driver,
        perSpaceOptions,
        options.expectedDatabasePolicies,
        options.leftoverSignatures ?? [],
      );
    } catch (error) {
      await this.rollbackAfterFailure(driver);
      throw error;
    }
    if (!result.ok) {
      await this.rollbackAfterFailure(driver);
      return notOk(withDatabaseUnchanged(result.failure, true));
    }
    try {
      await this.commitTransaction(driver);
    } catch (error) {
      await this.rollbackAfterFailure(driver);
      throw error;
    }
    return result;
  }

  // Runs only after a failure, which is what the caller reports: a ROLLBACK that also fails, for
  // example on a lost connection, must not replace it.
  private async rollbackAfterFailure(
    driver: SqlMigrationRunnerExecuteOptions<PostgresPlanTargetDetails>['driver'],
  ): Promise<void> {
    await this.rollbackTransaction(driver).catch(() => undefined);
  }

  private async executeSpaces(
    driver: SqlControlDriverInstance<string>,
    perSpaceOptions: ReadonlyArray<SqlMigrationRunnerExecuteOptions<PostgresPlanTargetDetails>>,
    expectedDatabasePolicies: DatabasePolicies | undefined,
    leftoverSignatures: readonly LeftoverSignature[],
  ): Promise<MigrationRunnerResult> {
    ensureNoSpaceDeclaresReservedName(perSpaceOptions, POSTGRES_RESERVED_SCHEMAS);
    const capabilitiesCheck = await this.ensureDatabaseProvidesCapabilities(
      driver,
      perSpaceOptions,
    );
    if (!capabilitiesCheck.ok) return capabilitiesCheck;
    if (expectedDatabasePolicies !== undefined) {
      await this.acquireLock(driver);
      const policiesCheck = await checkDatabasePoliciesHeld(
        this.family,
        driver,
        expectedDatabasePolicies,
      );
      if (!policiesCheck.ok) return policiesCheck;
    }
    const perSpaceResults: Array<{
      space: string;
      value: SqlMigrationRunnerSuccessValue;
    }> = [];
    for (const spaceOptions of perSpaceOptions) {
      const space = spaceOptions.space ?? spaceOptions.plan.spaceId;
      const result = await this.executeOnConnection({ ...spaceOptions, driver, space });
      if (!result.ok) {
        return notOk(withFailingSpace(result.failure, space));
      }
      perSpaceResults.push({ space, value: result.value });
    }
    const removedSignatures =
      leftoverSignatures.length === 0
        ? []
        : await this.family.removeLeftoverSignatures({ driver, signatures: leftoverSignatures });
    return ok({ perSpaceResults, removedSignatures });
  }

  private async applyPlan(
    driver: SqlMigrationRunnerExecuteOptions<PostgresPlanTargetDetails>['driver'],
    options: SqlMigrationRunnerExecuteOptions<PostgresPlanTargetDetails>,
    ops: readonly SqlMigrationPlanOperation<PostgresPlanTargetDetails>[],
    signedWithOther: boolean,
  ): Promise<Result<ApplyPlanSuccessValue, SqlMigrationRunnerFailure>> {
    const checks = options.executionChecks;
    const runPrechecks = checks?.prechecks !== false; // Default true
    const runPostchecks = checks?.postchecks !== false; // Default true
    const runIdempotency = checks?.idempotencyChecks !== false; // Default true

    let operationsExecuted = 0;
    const executedOperations: Array<SqlMigrationPlanOperation<PostgresPlanTargetDetails>> = [];
    const contracts = contractsWithViews(options);
    for (const operation of ops) {
      options.callbacks?.onOperationStart?.(operation);
      try {
        // Idempotency probe: only run if both postchecks and idempotency checks are enabled
        if (runPostchecks && runIdempotency) {
          const postcheckAlreadySatisfied = await this.expectationsAreSatisfied(
            driver,
            operation.postcheck,
          );
          if (postcheckAlreadySatisfied) {
            executedOperations.push(this.createPostcheckPreSatisfiedSkipRecord(operation));
            continue;
          }
        }

        const position: PlanPosition = {
          contract: options.destinationContract,
          operationIndex: ops.indexOf(operation),
          operations: ops,
          edges: options.migrationEdges,
          signedWithOther,
          contractsWithViews: contracts,
          visibleViews:
            contracts.length > 0 ? (await driver.query<VisibleView>(VISIBLE_VIEWS_SQL)).rows : [],
        };

        // Prechecks: only run if enabled
        if (runPrechecks) {
          const precheckResult = await this.runExpectationSteps(
            driver,
            operation.precheck,
            operation,
            'precheck',
            position,
          );
          if (!precheckResult.ok) {
            return precheckResult;
          }
        }

        const executeResult = await this.runExecuteSteps(driver, operation, position);
        if (!executeResult.ok) {
          return executeResult;
        }

        // Postchecks: only run if enabled
        if (runPostchecks) {
          const postcheckResult = await this.runExpectationSteps(
            driver,
            operation.postcheck,
            operation,
            'postcheck',
            position,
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

  /**
   * The target's `_prisma` contract space creates the tables the runner writes. Without them a space's operations would run and its signature write would then fail. Runs after the space's signature read, which reports a database a release candidate set up, whose tables are in the schema `prisma_contract`, as `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`, so this reports only a database the space was never applied to.
   */
  private async ensurePrismaTablesExist(
    driver: SqlMigrationRunnerExecuteOptions<PostgresPlanTargetDetails>['driver'],
  ): Promise<Result<void, SqlMigrationRunnerFailure>> {
    const tables = Object.values(PRISMA_TABLE_NAMES);
    const found = await driver.query<{ readonly table: PrismaTableName }>(
      'SELECT "table" FROM unnest($1::text[], $2::text[]) AS t("table", "qualified") WHERE to_regclass("qualified") IS NULL',
      [tables, tables.map((table) => qualifiedPrismaTable(table))],
    );
    const missing = found.rows.map((row) => row.table);
    if (missing.length === 0) return okVoid();
    return notOk(
      prismaTablesMissingFailure({
        missing: missing.map(prismaTableLocation),
        locations: PRISMA_TABLES_LOCATIONS,
        signatureLocation: this.family.signatureLocation,
      }),
    );
  }

  private async runExpectationSteps(
    driver: SqlMigrationRunnerExecuteOptions<PostgresPlanTargetDetails>['driver'],
    steps: readonly SqlMigrationPlanOperationStep[],
    operation: SqlMigrationPlanOperation<PostgresPlanTargetDetails>,
    phase: 'precheck' | 'postcheck',
    plan: PlanPosition,
  ): Promise<Result<void, SqlMigrationRunnerFailure>> {
    for (const step of steps) {
      const result = await driver.query(step.sql, step.params ?? []);
      if (!this.stepResultIsTrue(result.rows)) {
        const code =
          phase === 'precheck' ? 'MIGRATION.PRECHECK_FAILED' : 'MIGRATION.POSTCHECK_FAILED';
        const failed = `Operation ${operation.id} failed during ${phase}: ${step.description}`;
        const notMoved = phase === 'precheck' ? variantRowsNotMovedOf(step) : undefined;
        const schema = operation.target.details?.schema;
        if (notMoved !== undefined && schema !== undefined) {
          const counted = await driver.query<{ rows: number }>(
            `SELECT COUNT(*)::int AS rows FROM ${qualifyTableName(schema, notMoved.table)} WHERE ${variantRowsCondition(notMoved.rows)}`,
          );
          return runnerFailure(
            code,
            variantRowsNotMovedSummary(notMoved, counted.rows[0]?.rows ?? 0, step.description),
            { meta: { variantRowsNotMoved: notMoved } },
          );
        }
        const blockedSchema = schemaContentsOf(step);
        const objects =
          blockedSchema === undefined
            ? undefined
            : await driver.query<BlockingObject>(SCHEMA_OBJECTS_SQL, [blockedSchema]);
        if (blockedSchema !== undefined && objects !== undefined && objects.rows.length > 0) {
          const blockingObjects = schemaBlockingObjects(blockedSchema, objects.rows);
          return runnerFailure(code, schemaObjectsSummary(blockedSchema, blockingObjects), {
            why: failed,
            meta: {
              failedCheck: { operationId: operation.id, phase, description: step.description },
              blockingObjects,
            },
          });
        }
        const holdsOnly = schemaHoldsOnlyOf(step);
        const unexpectedObjects =
          holdsOnly === undefined
            ? []
            : (
                await driver.query<BlockingObject>(
                  UNEXPECTED_SCHEMA_OBJECTS_SQL,
                  unexpectedSchemaObjectsParams(holdsOnly),
                )
              ).rows;
        if (holdsOnly !== undefined && unexpectedObjects.length > 0) {
          return runnerFailure(
            code,
            unexpectedObjectsSummary(holdsOnly.schema, unexpectedObjects),
            {
              why: failed,
              meta: {
                failedCheck: { operationId: operation.id, phase, description: step.description },
                blockingObjects: unexpectedObjects,
              },
            },
          );
        }
        const dependedOn = tableDependentsOf(step);
        const dependents =
          dependedOn === undefined
            ? []
            : (
                await driver.query<BlockingObject>(TABLE_DEPENDENTS_SQL, [
                  dependedOn.schema,
                  dependedOn.table,
                ])
              ).rows;
        if (dependedOn !== undefined && dependents.length > 0) {
          const details = {
            schema: dependedOn.schema,
            objectType: 'table',
            name: dependedOn.table,
          } as const;
          return runnerFailure(code, dependentsSummary(details, operation.label, dependents), {
            why: failed,
            meta: {
              failedCheck: { operationId: operation.id, phase, description: step.description },
              blockingObjects: dependents,
            },
          });
        }
        const columnsOnly = tableHoldsOnlyColumnsOf(step);
        const unexpectedColumns =
          columnsOnly === undefined
            ? []
            : (
                await driver.query<UnexpectedColumn>(
                  UNEXPECTED_COLUMNS_SQL,
                  unexpectedColumnsParams(columnsOnly),
                )
              ).rows;
        if (columnsOnly !== undefined && unexpectedColumns.length > 0) {
          return runnerFailure(code, unexpectedColumnsSummary(columnsOnly, unexpectedColumns), {
            why: failed,
            meta: {
              failedCheck: { operationId: operation.id, phase, description: step.description },
              blockingObjects: unexpectedColumns.map(({ kind, name }) => ({ kind, name })),
            },
          });
        }
        const required = requiredColumnOf(step);
        const rowsWithoutValue =
          required === undefined
            ? undefined
            : await this.rowsWithoutValue(driver, operation, required, plan);
        const failedCheck = {
          operationId: operation.id,
          phase,
          description: step.description,
          ...ifDefined('expectation', step.expectation),
        };
        const holding =
          phase === 'precheck'
            ? await this.rowsHoldingValue(driver, step, operation, plan)
            : undefined;
        if (holding !== undefined) {
          return runnerFailure(code, holding.summary, {
            why: failed,
            meta: { failedCheck, rowsHoldingValue: holding.reports },
          });
        }
        return runnerFailure(code, rowsWithoutValue?.summary ?? failed, {
          ...ifDefined(
            'why',
            rowsWithoutValue !== undefined
              ? failed
              : phase === 'precheck'
                ? failedPrecheckWhy(failedCheck)
                : failedPostcheckWhy(failedCheck),
          ),
          meta: {
            failedCheck,
            ...ifDefined('rowsWithoutValue', rowsWithoutValue?.reports),
          },
        });
      }
    }
    return okVoid();
  }

  /**
   * Counts the rows that hold the stored value a removal check guards, as `rowsHoldingValueMeta`
   * marks the check, then those of every other removal of its migration whose check fails. A count
   * of the failed check that fails leaves the failure without it.
   */
  private rowsHoldingValue(
    driver: SqlMigrationRunnerExecuteOptions<PostgresPlanTargetDetails>['driver'],
    step: SqlMigrationPlanOperationStep,
    operation: SqlMigrationPlanOperation<PostgresPlanTargetDetails>,
    plan: PlanPosition,
  ): ReturnType<typeof rowsHoldingValueFailure> {
    const mark = rowsHoldingValueOf(step);
    if (mark === undefined) return Promise.resolve(undefined);
    const schemaOf = (marked: SqlMigrationPlanOperation<PostgresPlanTargetDetails>) => {
      const schema = marked.target.details?.schema;
      if (schema === undefined) {
        throw new InvariantError('A stored value removal names the schema of its table');
      }
      return schema;
    };
    return rowsHoldingValueFailure({
      failed: { operation, operationIndex: plan.operationIndex, check: step, mark },
      others: removalsOfMigration(plan.operations, plan.edges, plan.operationIndex),
      checkFails: async ({ check }) =>
        !this.stepResultIsTrue((await driver.query(check.sql, check.params ?? [])).rows),
      count: async ({ operation: counted, mark: { table, column, storedValue, path } }) => {
        const holding = holdingStoredValue(column, storedValue, path);
        const rows = await driver.query<{ rows: number }>(
          `SELECT COUNT(*)::int AS rows FROM ${qualifyTableName(schemaOf(counted), table)} WHERE ${holding.condition}`,
          holding.params,
        );
        return rows.rows[0]?.rows ?? 0;
      },
      keepDataEdit: ({ operation: kept, mark: keptMark }) =>
        keepRowsEdit(
          postgresMarkedRemoval(schemaOf(kept), keptMark),
          keptMark,
          postgresStoredValueCallClasses,
        ),
    });
  }

  /**
   * Counts the rows the failed step's column has no value in, then those of every other column the
   * failed operation's migration makes required.
   */
  private rowsWithoutValue(
    driver: SqlMigrationRunnerExecuteOptions<PostgresPlanTargetDetails>['driver'],
    operation: SqlMigrationPlanOperation<PostgresPlanTargetDetails>,
    required: RequiredColumn,
    plan: PlanPosition,
  ): ReturnType<typeof rowsWithoutValueFailure> {
    return rowsWithoutValueFailure({
      failed: [{ operation, operationIndex: plan.operationIndex, required }],
      others: requiredColumnsOfMigration(plan.operations, plan.edges, plan.operationIndex),
      schemaOf: ({ operation: marked }) => marked.target.details?.schema,
      count: async ({ operation: marked, required: column }) => {
        const schema = marked.target.details?.schema;
        if (schema === undefined) return 0;
        const conditions = [
          ...(column.reason !== 'newField' || column.variants !== undefined
            ? [`${quoteIdentifier(column.column)} IS NULL`]
            : []),
          ...(column.variants === undefined ? [] : [variantRowsCondition(column.variants)]),
        ];
        const where = conditions.length === 0 ? '' : ` WHERE ${conditions.join(' AND ')}`;
        const counted = await driver.query<{ rows: number }>(
          `SELECT COUNT(*)::int AS rows FROM ${qualifyTableName(schema, column.table)}${where}`,
        );
        return counted.rows[0]?.rows ?? 0;
      },
      contract: plan.contract,
      dataTransformTakesInvariant: true,
    });
  }

  private async runExecuteSteps(
    driver: SqlMigrationRunnerExecuteOptions<PostgresPlanTargetDetails>['driver'],
    operation: SqlMigrationPlanOperation<PostgresPlanTargetDetails>,
    plan: PlanPosition,
  ): Promise<Result<void, SqlMigrationRunnerFailure>> {
    for (const step of operation.execute) {
      try {
        await driver.query(step.sql, step.params ?? []);
      } catch (error: unknown) {
        if (SqlConnectionError.is(error)) {
          return runnerFailure(
            'MIGRATION.EXECUTION_FAILED',
            `Operation ${operation.id} failed during execution: ${step.description}`,
            {
              why: error.message,
              meta: {
                operationId: operation.id,
                stepDescription: step.description,
                sql: step.sql,
                sqlState: error.sqlState,
                connectionLost: true,
                transient: error.transient,
              },
            },
          );
        }
        if (SqlQueryError.is(error)) {
          const failingCheck =
            error.sqlState === CHECK_VIOLATION
              ? rowsFailingCheckOf({
                  operation,
                  constraint: error.constraint,
                  storage: plan.contract.storage,
                  operations: plan.operations,
                  operationIndex: plan.operationIndex,
                })
              : undefined;
          if (failingCheck !== undefined) {
            return runnerFailure('MIGRATION.EXECUTION_FAILED', failingCheck.summary, {
              why: failingCheck.why,
              meta: {
                rowsFailingCheck: failingCheck.fact,
                operationId: operation.id,
                stepDescription: step.description,
                sqlState: error.sqlState,
                constraint: error.constraint,
                table: error.table,
              },
            });
          }
          const dependents =
            error.sqlState === DEPENDENT_OBJECTS_STILL_EXIST ? dependentsOf(error.detail) : [];
          const details = operation.target.details;
          const readers =
            error.sqlState === FEATURE_NOT_SUPPORTED ? dependentsOf(error.detail) : dependents;
          const { views, others } = declaredViewsAmong(
            readers,
            plan.contractsWithViews,
            plan.visibleViews,
          );
          if (views.length > 0) {
            return runnerFailure(
              'MIGRATION.EXECUTION_FAILED',
              dependentsSummary(details, operation.label, readers),
              {
                why: declaredViewsBlockAdvice({
                  views,
                  others:
                    others.length === 0
                      ? undefined
                      : listed(others.map(({ kind, name }) => `${kind} ${name}`)),
                  migration: migrationInWords(plan),
                  offerMigration: plan.signedWithOther,
                  whenAViewReadsAChange: 'PostgreSQL keeps what a view reads from changing',
                  step: 'the one that fails',
                  texts: POSTGRES_VIEW_TEXTS,
                }),
                meta: {
                  dependentViews: views.map(({ sqlName }) => sqlName),
                  operationId: operation.id,
                  stepDescription: step.description,
                  sql: step.sql,
                  sqlState: error.sqlState,
                  detail: error.detail,
                },
              },
            );
          }
          return runnerFailure(
            'MIGRATION.EXECUTION_FAILED',
            dependents.length > 0 && details !== undefined
              ? dependentsSummary(details, operation.label, dependents)
              : `Operation ${operation.id} failed during execution: ${step.description}`,
            {
              why:
                schemaCreationRefusedWhy({
                  sql: step.sql,
                  sqlState: error.sqlState,
                  message: error.message,
                }) ?? error.message,
              meta: {
                ...ifDefined('failedTypeChange', failedTypeChangeOf(step, error.sqlState, plan)),
                ...ifDefined('blockingObjects', dependents.length > 0 ? dependents : undefined),
                operationId: operation.id,
                stepDescription: step.description,
                sql: step.sql,
                sqlState: error.sqlState,
                constraint: error.constraint,
                table: error.table,
                column: error.column,
                detail: error.detail,
              },
            },
          );
        }
        throw error;
      }
    }
    return okVoid();
  }

  private stepResultIsTrue(rows: readonly Record<string, unknown>[]): boolean {
    if (!rows || rows.length === 0) {
      return false;
    }
    const firstRow = rows[0];
    const firstValue = firstRow ? Object.values(firstRow)[0] : undefined;
    if (typeof firstValue === 'boolean') {
      return firstValue;
    }
    if (typeof firstValue === 'number') {
      return firstValue !== 0;
    }
    if (typeof firstValue === 'string') {
      const lower = firstValue.toLowerCase();
      // PostgreSQL boolean representations: 't'/'f', 'true'/'false', '1'/'0'
      if (lower === 't' || lower === 'true' || lower === '1') {
        return true;
      }
      if (lower === 'f' || lower === 'false' || lower === '0') {
        return false;
      }
      // For other strings, non-empty is truthy (though this case shouldn't occur for boolean checks)
      return firstValue.length > 0;
    }
    return Boolean(firstValue);
  }

  private async expectationsAreSatisfied(
    driver: SqlMigrationRunnerExecuteOptions<PostgresPlanTargetDetails>['driver'],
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

  private createPostcheckPreSatisfiedSkipRecord(
    operation: SqlMigrationPlanOperation<PostgresPlanTargetDetails>,
  ): SqlMigrationPlanOperation<PostgresPlanTargetDetails> {
    // Clone and freeze existing meta if present
    const clonedMeta = operation.meta ? cloneAndFreezeRecord(operation.meta) : undefined;

    // Create frozen runner metadata
    const runnerMeta = Object.freeze({
      skipped: true,
      reason: 'postcheck_pre_satisfied',
    });

    // Merge and freeze the combined meta
    const mergedMeta = Object.freeze({
      ...(clonedMeta ?? {}),
      runner: runnerMeta,
    });

    // Clone and freeze arrays to prevent mutation
    const frozenPostcheck = Object.freeze([...operation.postcheck]);

    return Object.freeze({
      id: operation.id,
      label: operation.label,
      ...ifDefined('summary', operation.summary),
      operationClass: operation.operationClass,
      target: operation.target, // Already frozen from plan creation
      precheck: Object.freeze([]),
      execute: Object.freeze([]),
      postcheck: frozenPostcheck,
      ...ifDefined('meta', operation.meta || mergedMeta ? mergedMeta : undefined),
    });
  }

  private signatureMatchesDestination(
    signature: ContractSignatureRecord | null,
    plan: SqlMigrationRunnerExecuteOptions<PostgresPlanTargetDetails>['plan'],
  ): boolean {
    if (!signature) {
      return false;
    }
    if (signature.storageHash !== plan.destination.storageHash) {
      return false;
    }
    if (plan.destination.profileHash && signature.profileHash !== plan.destination.profileHash) {
      return false;
    }
    return true;
  }

  private enforcePolicyCompatibility(
    policy: MigrationOperationPolicy,
    operations: readonly SqlMigrationPlanOperation<PostgresPlanTargetDetails>[],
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

  /**
   * Refuses a database that does not provide a capability some space's destination contract requires of it. It reads the server's version once and checks every space before any space runs, so a refused run sends nothing that changes the database.
   */
  private async ensureDatabaseProvidesCapabilities(
    driver: SqlControlDriverInstance<string>,
    perSpaceOptions: ReadonlyArray<SqlMigrationRunnerExecuteOptions<PostgresPlanTargetDetails>>,
  ): Promise<Result<void, SqlMigrationRunnerFailure>> {
    const serverVersionNumber = await readPostgresServerVersionNumber(driver);
    return checkSpacesDatabaseCapabilities(perSpaceOptions, (required) =>
      postgresDatabaseCapabilitiesNotProvided({
        required,
        table: this.capabilitiesByVersion,
        serverVersionNumber,
      }),
    );
  }

  private ensureSignatureCompatibility(
    signature: ContractSignatureRecord | null,
    plan: SqlMigrationRunnerExecuteOptions<PostgresPlanTargetDetails>['plan'],
  ): Result<void, SqlMigrationRunnerFailure> {
    const origin = plan.origin ?? null;
    if (!origin) {
      return okVoid();
    }

    if (!signature) {
      return runnerFailure(
        'MIGRATION.SIGNATURE_ORIGIN_MISMATCH',
        `Missing contract signature: expected origin storage hash ${origin.storageHash}.`,
        {
          meta: {
            expectedOriginStorageHash: origin.storageHash,
          },
        },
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
    contract: SqlMigrationRunnerExecuteOptions<PostgresPlanTargetDetails>['destinationContract'],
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
    driver: SqlMigrationRunnerExecuteOptions<PostgresPlanTargetDetails>['driver'],
    options: SqlMigrationRunnerExecuteOptions<PostgresPlanTargetDetails>,
    existingSignature: ContractSignatureRecord | null,
    space: string,
  ): Promise<Result<void, SqlMigrationRunnerFailure>> {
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
    driver: SqlMigrationRunnerExecuteOptions<PostgresPlanTargetDetails>['driver'],
    options: SqlMigrationRunnerExecuteOptions<PostgresPlanTargetDetails>,
    executedOperations: readonly SqlMigrationPlanOperation<PostgresPlanTargetDetails>[],
    planOpsLength: number,
  ): Promise<void> {
    const plan = options.plan;
    const space = plan.spaceId;
    const edges = options.migrationEdges;
    const totalEdgeOps = edges.reduce((sum, edge) => sum + edge.operationCount, 0);
    if (totalEdgeOps !== planOpsLength) {
      throw new InvariantError(
        `Ledger write: plan.operations length (${planOpsLength}) does not match sum of migrationEdges operationCount (${totalEdgeOps})`,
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

  private async acquireLock(
    driver: SqlMigrationRunnerExecuteOptions<PostgresPlanTargetDetails>['driver'],
  ): Promise<void> {
    await driver.query(SIGNATURE_LOCK_SQL, [SIGNATURE_LOCK_KEY]);
  }

  /** The migration's DDL can hold money literals, such as `DEFAULT '12.34'::money`, which PostgreSQL reads by the session's monetary locale. */
  private async readMoneyLiteralsInCents(
    driver: SqlMigrationRunnerExecuteOptions<PostgresPlanTargetDetails>['driver'],
  ): Promise<void> {
    await driver.query(SET_LOCAL_LC_MONETARY_SQL, [CONTROL_PLANE_LC_MONETARY]);
  }

  private async beginTransaction(
    driver: SqlMigrationRunnerExecuteOptions<PostgresPlanTargetDetails>['driver'],
  ): Promise<void> {
    await driver.query('BEGIN');
  }

  private async commitTransaction(
    driver: SqlMigrationRunnerExecuteOptions<PostgresPlanTargetDetails>['driver'],
  ): Promise<void> {
    await driver.query('COMMIT');
  }

  private async rollbackTransaction(
    driver: SqlMigrationRunnerExecuteOptions<PostgresPlanTargetDetails>['driver'],
  ): Promise<void> {
    await driver.query('ROLLBACK');
  }
}
