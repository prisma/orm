import type { ContractSignatureRecord } from '@internal/contract/types';
import {
  checkDatabasePoliciesHeld,
  ensureNoSpaceDeclaresReservedName,
  type PlanMigration,
  planMigrationsOf,
  prismaTablesMissingFailure,
  recordMigration,
  runnerFailure,
  runnerSuccess,
  type SqlControlFamilyInstance,
  type SqlMigrationPlanContractInfo,
  type SqlMigrationPlanOperationStep,
  type SqlMigrationRunner,
  type SqlMigrationRunnerExecuteOptions,
  type SqlMigrationRunnerFailure,
  type SqlMigrationRunnerResult,
  type SqlMigrationRunnerSuccessValue,
  variantRowsNotMovedOf,
  variantRowsNotMovedSummary,
} from '@internal/family-sql/control';
import {
  type BlockingObject,
  type DatabasePolicies,
  failedPostcheckWhy,
  failedPrecheckWhy,
  isPrismaContractSpace,
  type LeftoverSignature,
  type LeftoverSignatureNotRemoved,
  type MigrationOperationPolicy,
  type MigrationRunnerFailure,
  type MigrationRunnerResult,
  migrationRunnerFailure,
  schemaCheckWhy,
  withDatabaseUnchanged,
  withFailingSpace,
} from '@internal/framework-components/control';
import { deriveProvidedInvariants } from '@internal/migration-tools/invariants';
import { ledgerOriginFromStored } from '@internal/migration-tools/ledger-origin';
import type { SqlControlDriverInstance } from '@internal/sql-contract/types';
import { ifDefined } from '@internal/utils/defined';
import { isInvariantError } from '@internal/utils/invariant-error';
import { notOk, ok, okVoid, type Result } from '@internal/utils/result';
import {
  isStructuredError,
  type NextAction,
  type StructuredError,
} from '@internal/utils/structured-error';
import { mysqlError } from '../errors';
import {
  PRISMA_TABLE_NAMES,
  PRISMA_TABLES_LOCATIONS,
  type PrismaTableName,
} from '../prisma-tables';
import { isNoSuchTableError, isSchemaNotAsExpectedError, isServerAnswer } from '../server-errors';
import { withSignatureLock } from '../signature-lock';
import { firstValueHolds, quoteIdentifier } from '../sql-utils';
import {
  blockingObjects,
  CONSTRAINT_NAME_TAKEN_SQL,
  constraintNameTakenOf,
  constraintNameTakenSummary,
  dependentsSummary,
  NAME_TAKEN_SQL,
  nameTakenSummary,
  TABLE_DEPENDENTS_SQL,
  tableDependentsOf,
  tableDependentsParams,
  tableHoldsOnlyColumnsOf,
  tableNameTakenOf,
  type UnexpectedColumn,
  unexpectedColumnObjects,
  unexpectedColumnsSql,
  unexpectedColumnsSummary,
} from './blocking-objects';
import {
  ensureMysqlDatabaseProvidesCapabilities,
  type MysqlDatabaseVersions,
  mysqlDatabaseVersions,
} from './database-capabilities';
import type { Op } from './operations';
import type { MysqlPlanTargetDetails } from './planner-target-details';
import { readMysqlOperations } from './read-operations';
import {
  newSpaceProgress,
  type RepeatedOperations,
  type SpaceProgress,
  type StopText,
  stopText,
} from './recorded-migrations';
import { MYSQL_RESERVED_TABLES } from './reserved-tables';
import { variantRowsCondition } from './variant-rows';

type Options = SqlMigrationRunnerExecuteOptions<MysqlPlanTargetDetails>;
type Driver = SqlControlDriverInstance<string>;
type Checked = Result<void, SqlMigrationRunnerFailure>;

interface AppliedOperations {
  readonly result: Checked;
  readonly executed: readonly Op[];
  readonly executedCount: number;
}

/** A migration whose operations have run or were found done, with those operations as they ran. */
interface FinishedMigration {
  readonly migration: PlanMigration;
  readonly executedOperations: readonly Op[];
}

/** The apply of one space, and how far it got. */
interface SpaceRun {
  readonly options: Options;
  readonly operations: readonly Op[];
  readonly progress: SpaceProgress;
  /** The signature as the run last read or wrote it. */
  signature: Pick<ContractSignatureRecord, 'storageHash'> | null;
  /** The finished migrations that are not recorded yet, in the order they were applied. */
  unrecorded: readonly FinishedMigration[];
}

/** An error without a structured code, such as a driver's socket error, thrown while a space applied: reported as `MIGRATION.EXECUTION_FAILED`, with its own code, when it has one, in `errorCode`. */
function failureFromThrown(error: unknown): MigrationRunnerFailure {
  const errorCode: unknown =
    typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : undefined;
  return migrationRunnerFailure(
    'MIGRATION.EXECUTION_FAILED',
    error instanceof Error ? error.message : String(error),
    { meta: typeof errorCode === 'string' ? { errorCode } : {}, cause: error },
  );
}

function proseOf(steps: readonly NextAction[]): string {
  return steps.map(({ label, url }) => `${label}${url === undefined ? '' : `: ${url}`}.`).join(' ');
}

/** `why` with `added` after it, each a sentence of its own. */
function withSentence(why: string | undefined, added: string): string {
  if (why === undefined) return added;
  return `${why}${/[.!?]$/.test(why) ? '' : '.'} ${added}`;
}

/** The structured error thrown while a space applied, keeping its code, advice and docs link, with the space and whether the database changed added to its facts, and what the stop left behind to its why, with the step that needs before its own. */
function withSpaceFacts<T extends StructuredError>(
  error: T,
  failingSpace: string,
  databaseUnchanged: boolean,
  { why, nextActions }: StopText,
): T {
  return Object.assign(error, {
    meta: { ...(error.meta ?? {}), failingSpace, databaseUnchanged },
    ...(why === undefined ? {} : { why: withSentence(error.why, why) }),
    ...(nextActions === undefined
      ? {}
      : {
          nextActions: [...nextActions, ...(error.nextActions ?? [])],
          fix: [proseOf(nextActions), error.fix].filter((text) => text !== undefined).join(' '),
        }),
  });
}

function withStopText(failure: MigrationRunnerFailure, text: StopText): MigrationRunnerFailure {
  const { why, nextActions } = text;
  if (why === undefined && nextActions === undefined) return failure;
  return Object.assign(
    migrationRunnerFailure(failure.code, failure.message, {
      why: why === undefined ? failure.why : withSentence(failure.why, why),
      ...ifDefined('nextActions', nextActions),
      ...ifDefined('fix', nextActions === undefined ? undefined : proseOf(nextActions)),
      meta: failure.meta,
      ...ifDefined('cause', failure.cause),
    }),
    ifDefined('stack', failure.stack),
  );
}

/** Whether the database lacks `table`. The server is asked to open it, since `information_schema` also hides a table the role holds no grant on: only its answer that no such table exists means the table is missing, and any other failure is thrown. */
async function prismaTableMissing(driver: Driver, table: PrismaTableName): Promise<boolean> {
  try {
    await driver.query(`SELECT 1 FROM ${quoteIdentifier(table)} LIMIT 0`);
    return false;
  } catch (error) {
    if (isNoSuchTableError(error)) return true;
    throw error;
  }
}

function skipRecord(operation: Op): Op {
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

/**
 * The MySQL migration runner. MySQL commits every DDL statement as it runs, so no transaction can undo an apply: the runner applies one space at a time, checks each operation before and after it runs, and records each migration as soon as its operations have run, its ledger entry and the signature in one transaction. So a failure leaves the migrations before the one that stopped recorded, and no later run repeats them: a check describes the database right after its own operation, and a later migration may change that on purpose. Before it records the last migration, it verifies the space's schema with the caller's strictness (every space but the `_prisma` space, whose tables introspection hides and whose first migration checks their columns itself). Running the apply again skips the operations of the stopped migration whose checks hold. The whole apply holds the signature lock, which MySQL keeps for the session, so it is released on the same connection when the apply ends.
 */
class MysqlMigrationRunner implements SqlMigrationRunner<MysqlPlanTargetDetails> {
  constructor(
    private readonly family: SqlControlFamilyInstance,
    private readonly versions: MysqlDatabaseVersions,
  ) {}

  async execute(options: {
    readonly driver: Driver;
    readonly perSpaceOptions: ReadonlyArray<Options>;
    readonly expectedDatabasePolicies?: DatabasePolicies;
    readonly leftoverSignatures?: readonly LeftoverSignature[];
  }): Promise<MigrationRunnerResult> {
    const { driver, perSpaceOptions, expectedDatabasePolicies } = options;
    if (perSpaceOptions.length === 0) return ok({ perSpaceResults: [] });
    ensureNoSpaceDeclaresReservedName(perSpaceOptions, MYSQL_RESERVED_TABLES);
    return withSignatureLock(
      driver,
      async () => {
        const capabilitiesCheck = await ensureMysqlDatabaseProvidesCapabilities(
          driver,
          perSpaceOptions,
          this.versions,
        );
        if (!capabilitiesCheck.ok) return capabilitiesCheck;
        if (expectedDatabasePolicies !== undefined) {
          const policiesCheck = await checkDatabasePoliciesHeld(
            this.family,
            driver,
            expectedDatabasePolicies,
          );
          if (!policiesCheck.ok) return notOk(withDatabaseUnchanged(policiesCheck.failure, true));
        }
        const applied = await this.#applySpaces(driver, perSpaceOptions, expectedDatabasePolicies);
        if (!applied.ok) return applied;
        const removal = await this.#removeLeftoverSignatures(
          driver,
          options.leftoverSignatures ?? [],
        );
        return ok({ ...applied.value, ...removal });
      },
      (result) => result.ok,
    );
  }

  async executeOnConnection(options: Options): Promise<SqlMigrationRunnerResult> {
    ensureNoSpaceDeclaresReservedName([options], MYSQL_RESERVED_TABLES);
    return this.#applySpace(options, newSpaceProgress());
  }

  async #applySpaces(
    driver: Driver,
    perSpaceOptions: ReadonlyArray<Options>,
    policies: DatabasePolicies | undefined,
  ): Promise<MigrationRunnerResult> {
    const perSpaceResults: { space: string; value: SqlMigrationRunnerSuccessValue }[] = [];
    let changedBefore = false;
    for (const spaceOptions of perSpaceOptions) {
      const space = spaceOptions.space ?? spaceOptions.plan.spaceId;
      const progress = newSpaceProgress();
      let result: Result<SqlMigrationRunnerSuccessValue, MigrationRunnerFailure>;
      try {
        result = await this.#applySpace({ ...spaceOptions, driver, space }, progress);
      } catch (error) {
        if (isInvariantError(error)) throw error;
        const databaseUnchanged = !changedBefore && !progress.changedDatabase;
        if (isStructuredError(error)) {
          throw withSpaceFacts(
            error,
            space,
            databaseUnchanged,
            stopText(
              undefined,
              progress,
              space,
              await this.#repeatedOperations(driver, progress),
              policies,
            ),
          );
        }
        result = notOk(failureFromThrown(error));
      }
      if (!result.ok) {
        return notOk(
          withFailingSpace(
            withDatabaseUnchanged(
              withStopText(
                result.failure,
                stopText(
                  result.failure.code,
                  progress,
                  space,
                  await this.#repeatedOperations(driver, progress),
                  policies,
                ),
              ),
              !changedBefore && !progress.changedDatabase,
            ),
            space,
          ),
        );
      }
      changedBefore ||= progress.changedDatabase;
      perSpaceResults.push({ space, value: result.value });
    }
    return ok({ perSpaceResults });
  }

  async #applySpace(options: Options, progress: SpaceProgress): Promise<SqlMigrationRunnerResult> {
    const { driver } = options;
    if (options.space !== undefined && options.space !== options.plan.spaceId) {
      throw mysqlError(
        'MIGRATION.CONTRACT_SPACE_VIOLATION',
        `SqlMigrationRunner: options.space (${options.space}) does not match plan.spaceId (${options.plan.spaceId})`,
        { meta: { spaceId: options.space, planSpaceId: options.plan.spaceId } },
      );
    }
    const space = options.plan.spaceId;
    const operations = readMysqlOperations(await Promise.all(options.plan.operations), {
      space,
      migrations: options.migrationEdges,
    });

    const destinationCheck = this.#checkDestination(
      options.plan.destination,
      options.destinationContract,
    );
    if (!destinationCheck.ok) return destinationCheck;
    const policyCheck = this.#checkPolicy(options.policy, operations);
    if (!policyCheck.ok) return policyCheck;

    const existingSignature = await this.family.readSignature({ driver, space });
    if (!isPrismaContractSpace(space)) {
      const tablesCheck = await this.#ensurePrismaTablesExist(driver);
      if (!tablesCheck.ok) return tablesCheck;
    }
    const originCheck = this.#checkOrigin(existingSignature, options.plan.origin ?? null);
    if (!originCheck.ok) return originCheck;
    const migrations = planMigrationsOf(operations.length, options.migrationEdges);
    const startCheck = this.#checkPlannedStart(options, operations, migrations, existingSignature);
    if (!startCheck.ok) return startCheck;
    progress.startedAt = existingSignature?.storageHash ?? null;
    progress.migrationCount = migrations.length;

    const isSelfEdge = options.plan.origin?.storageHash === options.plan.destination.storageHash;
    const atDestination =
      existingSignature !== null &&
      existingSignature.storageHash === options.plan.destination.storageHash &&
      (options.plan.destination.profileHash === undefined ||
        existingSignature.profileHash === options.plan.destination.profileHash);
    const skipOperations = atDestination && options.plan.origin != null && !isSelfEdge;
    const existingInvariants = new Set(existingSignature?.invariants ?? []);
    const signatureHoldsPlan =
      options.plan.providedInvariants.every((id) => existingInvariants.has(id)) &&
      (isSelfEdge || (atDestination && options.databasePolicies !== undefined));

    const run: SpaceRun = {
      options,
      operations,
      progress,
      signature: existingSignature,
      unrecorded: [],
    };
    let operationsExecuted = 0;
    for (const migration of migrations) {
      progress.current = migration;
      progress.finished = [];
      const applied: AppliedOperations = skipOperations
        ? { result: okVoid(), executed: [], executedCount: 0 }
        : await this.#applyOperations(run, migration);
      if (!applied.result.ok) return applied.result;
      operationsExecuted += applied.executedCount;

      if (migration.last && !isPrismaContractSpace(space)) {
        const verified = await this.#verifySchema(driver, options);
        if (!verified.ok) return verified;
      }

      run.unrecorded = [...run.unrecorded, { migration, executedOperations: applied.executed }];
      // While every operation is found done, a signature would claim a contract that nobody compared the database with.
      const mayBeAdopted =
        existingSignature === null && !migration.last && !isPrismaContractSpace(space);
      if (operationsExecuted === 0 && (signatureHoldsPlan || mayBeAdopted)) continue;
      const recorded = await this.#recordFinished(run);
      if (!recorded.ok) return recorded;
    }

    const { databasePolicies } = options;
    if (run.unrecorded.length > 0 && databasePolicies !== undefined) {
      if (atDestination) {
        await this.#recordPoliciesOnly(driver, databasePolicies, progress);
      } else {
        run.unrecorded = [
          { migration: { edge: undefined, start: 0, end: 0, last: true }, executedOperations: [] },
        ];
        const recorded = await this.#recordFinished(run);
        if (!recorded.ok) return recorded;
      }
    }
    return runnerSuccess({ operationsPlanned: operations.length, operationsExecuted });
  }

  async #verifySchema(driver: Driver, options: Options): Promise<Checked> {
    const schema = await this.family.introspect({ driver, contract: options.destinationContract });
    const verified = this.family.verifySchema({
      contract: options.destinationContract,
      schema,
      strict: options.strictVerification ?? true,
      frameworkComponents: options.frameworkComponents,
    });
    if (verified.ok) return okVoid();
    return runnerFailure('MIGRATION.SCHEMA_VERIFY_FAILED', verified.summary, {
      why: schemaCheckWhy(verified.schema.issues),
      meta: { schemaIssues: verified.schema.issues },
    });
  }

  /**
   * The target's `_prisma` contract space creates the tables the runner writes. Without them a space's operations would run, and stay applied, and its signature write would then fail. Runs after the space's signature read, which reports a database whose Prisma contract space is at its earlier contract, the release candidates', as `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`, whether the space's migration has not run or stopped part way, so this reports only a database the space was never applied to.
   */
  async #ensurePrismaTablesExist(driver: Driver): Promise<Checked> {
    const missing: PrismaTableName[] = [];
    for (const table of Object.values(PRISMA_TABLE_NAMES)) {
      if (await prismaTableMissing(driver, table)) missing.push(table);
    }
    if (missing.length === 0) return okVoid();
    return notOk(
      prismaTablesMissingFailure({
        missing,
        locations: PRISMA_TABLES_LOCATIONS,
        signatureLocation: this.family.signatureLocation,
      }),
    );
  }

  /** Runs the operations of one migration of the plan. */
  async #applyOperations(run: SpaceRun, { start, end }: PlanMigration): Promise<AppliedOperations> {
    const { options, progress } = run;
    const { driver } = options;
    const checks = options.executionChecks;
    const runPrechecks = checks?.prechecks !== false;
    const runPostchecks = checks?.postchecks !== false;
    const runIdempotency = checks?.idempotencyChecks !== false;
    const executed: Op[] = [];
    let executedCount = 0;
    const stop = (result: Checked): AppliedOperations => ({ result, executed, executedCount });
    for (const operation of run.operations.slice(start, end)) {
      options.callbacks?.onOperationStart?.(operation);
      try {
        if (runPostchecks && runIdempotency && (await this.#allHold(driver, operation.postcheck))) {
          executed.push(skipRecord(operation));
          progress.finished = [...progress.finished, operation];
          continue;
        }
        if (runPrechecks) {
          const precheck = await this.#runChecks(driver, operation, 'precheck');
          if (!precheck.ok) return stop(precheck);
        }
        const execution = await this.#runSteps(run, operation);
        if (!execution.ok) return stop(execution);
        if (operation.execute.length > 0) executedCount += 1;
        progress.finished = [...progress.finished, operation];
        if (runPostchecks) {
          const postcheck = await this.#runChecks(driver, operation, 'postcheck');
          if (!postcheck.ok) return stop(postcheck);
        }
        executed.push(operation);
      } finally {
        options.callbacks?.onOperationComplete?.(operation);
      }
    }
    return stop(okVoid());
  }

  async #allHold(
    driver: Driver,
    steps: readonly SqlMigrationPlanOperationStep[],
  ): Promise<boolean> {
    if (steps.length === 0) return false;
    for (const step of steps) {
      if (!firstValueHolds((await driver.query(step.sql, step.params ?? [])).rows)) return false;
    }
    return true;
  }

  async #runChecks(
    driver: Driver,
    operation: Op,
    phase: 'precheck' | 'postcheck',
  ): Promise<Checked> {
    for (const step of operation[phase]) {
      if (firstValueHolds((await driver.query(step.sql, step.params ?? [])).rows)) continue;
      const notMoved = phase === 'precheck' ? variantRowsNotMovedOf(step) : undefined;
      if (notMoved !== undefined) {
        const counted = await driver.query<{ rows: number | string }>(
          `SELECT COUNT(*) AS \`rows\` FROM ${quoteIdentifier(notMoved.table)} WHERE ${variantRowsCondition(notMoved.rows)}`,
        );
        return runnerFailure(
          'MIGRATION.PRECHECK_FAILED',
          variantRowsNotMovedSummary(
            notMoved,
            Number(counted.rows[0]?.rows ?? 0),
            step.description,
          ),
          { meta: { variantRowsNotMoved: notMoved } },
        );
      }
      const failedCheck = {
        operationId: operation.id,
        phase,
        description: step.description,
        ...ifDefined('expectation', step.expectation),
      };
      const blocking =
        phase === 'precheck'
          ? await this.#blockingObjectsFailure(driver, step, operation)
          : undefined;
      if (blocking !== undefined) {
        return runnerFailure('MIGRATION.PRECHECK_FAILED', blocking.summary, {
          why: `Operation ${operation.id} failed during ${phase}: ${step.description}`,
          meta: { failedCheck, blockingObjects: blocking.objects },
        });
      }
      return runnerFailure(
        phase === 'precheck' ? 'MIGRATION.PRECHECK_FAILED' : 'MIGRATION.POSTCHECK_FAILED',
        `Operation ${operation.id} failed during ${phase}: ${step.description}`,
        {
          why:
            phase === 'precheck' ? failedPrecheckWhy(failedCheck) : failedPostcheckWhy(failedCheck),
          meta: { failedCheck },
        },
      );
    }
    return okVoid();
  }

  /** The objects in the database a failed check of the first migration of the `_prisma` space names in its meta, with a summary that names them, as PostgreSQL's runner gives them. */
  async #blockingObjectsFailure(
    driver: Driver,
    step: SqlMigrationPlanOperationStep,
    operation: Op,
  ): Promise<
    { readonly summary: string; readonly objects: readonly BlockingObject[] } | undefined
  > {
    if (tableDependentsOf(step) !== undefined) {
      const dependents = await this.#dependentsOfEveryTable(driver, operation);
      if (dependents.length > 0) {
        return {
          summary: dependentsSummary(dependents),
          objects: dependents.flatMap(({ objects }) => blockingObjects(objects)),
        };
      }
    }
    const nameTaken = tableNameTakenOf(step);
    if (nameTaken !== undefined) {
      const { rows } = await driver.query<BlockingObject>(NAME_TAKEN_SQL, [nameTaken.table]);
      if (rows.length > 0) {
        return { summary: nameTakenSummary(nameTaken.table, rows), objects: blockingObjects(rows) };
      }
    }
    const constraintTaken = constraintNameTakenOf(step);
    if (constraintTaken !== undefined) {
      const { rows } = await driver.query<BlockingObject>(CONSTRAINT_NAME_TAKEN_SQL, [
        constraintTaken.constraint,
        constraintTaken.table,
      ]);
      if (rows.length > 0) {
        return {
          summary: constraintNameTakenSummary(
            constraintTaken.table,
            constraintTaken.constraint,
            rows,
          ),
          objects: blockingObjects(rows),
        };
      }
    }
    const holdsOnly = tableHoldsOnlyColumnsOf(step);
    if (holdsOnly !== undefined) {
      const { rows } = await driver.query<UnexpectedColumn>(
        unexpectedColumnsSql(holdsOnly.columns),
        [holdsOnly.table, ...holdsOnly.columns.map((column) => column.toLowerCase())],
      );
      if (rows.length > 0) {
        return { summary: unexpectedColumnsSummary(rows), objects: unexpectedColumnObjects(rows) };
      }
    }
    return undefined;
  }

  /** What depends on each table whose own check of `operation` against dropping it fails, so one failed run names them all, and never a table the check passes, such as one that does not exist. */
  async #dependentsOfEveryTable(
    driver: Driver,
    operation: Op,
  ): Promise<readonly { readonly table: string; readonly objects: readonly BlockingObject[] }[]> {
    const found: { readonly table: string; readonly objects: readonly BlockingObject[] }[] = [];
    for (const check of operation.precheck) {
      const dependedOn = tableDependentsOf(check);
      if (dependedOn === undefined) continue;
      if (firstValueHolds((await driver.query(check.sql, check.params ?? [])).rows)) continue;
      const { rows } = await driver.query<BlockingObject>(
        TABLE_DEPENDENTS_SQL,
        tableDependentsParams(dependedOn.table),
      );
      if (rows.length > 0) found.push({ table: dependedOn.table, objects: rows });
    }
    return found;
  }

  /** Runs an operation's steps, and says in `progress` once one has changed the database, or may have. Before the first one, it records the migrations found done, since their checks may not hold any more afterwards, and since a record between two steps would end a transaction that the operation has opened. */
  async #runSteps(run: SpaceRun, operation: Op): Promise<Checked> {
    const { progress } = run;
    const { driver } = run.options;
    if (operation.execute.length > 0 && run.unrecorded.length > 0) {
      const recorded = await this.#recordFinished(run);
      if (!recorded.ok) return recorded;
    }
    for (const step of operation.execute) {
      try {
        await driver.query(step.sql, step.params ?? []);
      } catch (error) {
        progress.schemaNotAsExpected = isSchemaNotAsExpectedError(error);
        if (!isServerAnswer(error)) {
          progress.changedDatabase = true;
          progress.operationsChangedDatabase = true;
          if (operation.postcheck.length === 0) progress.partlyRun = operation;
        }
        const message = error instanceof Error ? error.message : String(error);
        return runnerFailure(
          'MIGRATION.EXECUTION_FAILED',
          `Operation ${operation.id} failed during execution: ${step.description}`,
          {
            why: message,
            meta: { operationId: operation.id, stepDescription: step.description, sql: step.sql },
          },
        );
      }
      progress.changedDatabase = true;
      progress.operationsChangedDatabase = true;
      progress.partlyRun = operation;
    }
    progress.partlyRun = undefined;
    return okVoid();
  }

  /**
   * Removes the leftover signatures after the last space, in a transaction of its own as each space's signature write has, under the lock the apply holds. Every space has committed by then, so a removal that fails does not fail the run: it removes none and reports every row as not removed, with the cause.
   */
  async #removeLeftoverSignatures(
    driver: Driver,
    signatures: readonly LeftoverSignature[],
  ): Promise<{
    readonly removedSignatures: readonly LeftoverSignature[];
    readonly signaturesNotRemoved?: readonly LeftoverSignatureNotRemoved[];
  }> {
    if (signatures.length === 0) return { removedSignatures: [] };
    try {
      await driver.query('START TRANSACTION');
      const removed = await this.family.removeLeftoverSignatures({ driver, signatures });
      await driver.query('COMMIT');
      return { removedSignatures: removed };
    } catch (error) {
      if (isInvariantError(error)) throw error;
      await driver.query('ROLLBACK').catch(() => undefined);
      const reason = error instanceof Error ? error.message : String(error);
      return {
        removedSignatures: [],
        signaturesNotRemoved: signatures
          .filter(({ space }) => !isPrismaContractSpace(space))
          .map((signature) => ({ ...signature, reason })),
      };
    }
  }

  /** A run that changes only the database's policies records them and signs nothing, in a transaction of its own as the signature write has. */
  async #recordPoliciesOnly(
    driver: Driver,
    policies: DatabasePolicies,
    progress: SpaceProgress,
  ): Promise<void> {
    await driver.query('START TRANSACTION');
    try {
      await this.family.recordDatabasePolicies({ driver, policies });
    } catch (error) {
      await driver.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
    progress.changedDatabase = true;
    await driver.query('COMMIT');
  }

  /** Records the finished migrations of `run`, each in the ledger and the signature, in one transaction: a run that dies here leaves all of them unrecorded, and the next one finds their operations done. */
  async #recordFinished(run: SpaceRun): Promise<Checked> {
    const { options, operations, progress, unrecorded } = run;
    const { driver } = options;
    let { signature } = run;
    await driver.query('START TRANSACTION');
    try {
      for (const finished of unrecorded) {
        const recorded = await recordMigration({
          family: this.family,
          options,
          operations,
          signature,
          ...finished,
        });
        if (!recorded.ok) {
          await driver.query('ROLLBACK');
          return recorded;
        }
        signature = recorded.value;
      }
    } catch (error) {
      await driver.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
    const migrations = unrecorded.map(({ migration }) => migration);
    progress.changedDatabase = true;
    progress.committing = migrations;
    await driver.query('COMMIT');
    progress.committing = [];
    progress.recorded = [...progress.recorded, ...migrations];
    run.signature = signature;
    run.unrecorded = [];
    return okVoid();
  }

  /** What of the stopped migration the next run would run again, for the user to look at. Left out are operations without statements, which only check, and those that only add and have a check, which lose nothing when repeated. */
  async #repeatedOperations(
    driver: Driver,
    { finished, partlyRun }: Readonly<SpaceProgress>,
  ): Promise<RepeatedOperations> {
    const certain: Op[] = [];
    const unchecked: Op[] = [];
    for (const operation of finished) {
      const { operationClass, execute, postcheck } = operation;
      if (execute.length === 0) continue;
      if (postcheck.length === 0) {
        certain.push(operation);
      } else if (operationClass === 'destructive' || operationClass === 'data') {
        try {
          if (!(await this.#allHold(driver, postcheck))) certain.push(operation);
        } catch {
          unchecked.push(operation);
        }
      }
    }
    return { certain, unchecked, partlyRun };
  }

  #checkDestination(
    destination: SqlMigrationPlanContractInfo,
    contract: Options['destinationContract'],
  ): Checked {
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
      destination.profileHash !== undefined &&
      contract.profileHash !== undefined &&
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

  #checkPolicy(policy: MigrationOperationPolicy, operations: readonly Op[]): Checked {
    const allowed = new Set(policy.allowedOperationClasses);
    const refused = operations.find((operation) => !allowed.has(operation.operationClass));
    if (refused === undefined) return okVoid();
    return runnerFailure(
      'MIGRATION.POLICY_VIOLATION',
      `Operation ${refused.id} has class "${refused.operationClass}" which is not allowed by policy.`,
      {
        why: `Policy only allows: ${policy.allowedOperationClasses.join(', ')}.`,
        meta: {
          operationId: refused.id,
          operationClass: refused.operationClass,
          allowedClasses: policy.allowedOperationClasses,
        },
      },
    );
  }

  /**
   * Refuses a plan made before another command recorded a migration. The lock keeps two commands from working at once, but each plans before it takes the lock, and the plans of `db init`, `db update`, and of `db migrate` on a database without a signature, assert no origin. Run after the other command, such a plan would repeat migrations that it finished. The `_prisma` space is left out: every command applies it, and its migration finds its own work done.
   */
  #checkPlannedStart(
    { plan }: Options,
    operations: readonly Op[],
    [first]: readonly PlanMigration[],
    signature: ContractSignatureRecord | null,
  ): Checked {
    const edge = first?.edge;
    if (edge === undefined || signature === null || isPrismaContractSpace(plan.spaceId)) {
      return okVoid();
    }
    const plannedFrom = ledgerOriginFromStored(edge.from);
    const provided =
      edge.from === edge.to
        ? deriveProvidedInvariants(operations.slice(first?.start, first?.end))
        : [];
    const appliedSince =
      provided.length > 0 && provided.every((id) => signature.invariants.includes(id));
    if (ledgerOriginFromStored(signature.storageHash) === plannedFrom && !appliedSince) {
      return okVoid();
    }
    const again = 'Run the command again: it then plans from where the database is now';
    return notOk(
      migrationRunnerFailure(
        'MIGRATION.SIGNATURE_ORIGIN_MISMATCH',
        appliedSince
          ? `The contract signature already records what the first migration provides (${provided.join(', ')}).`
          : `Existing contract signature (${signature.storageHash}) is not the one this run was planned from (${plannedFrom ?? 'none'}).`,
        {
          why: 'Another command changed this database after this one had planned what to do.',
          fix: `${again}.`,
          nextActions: [{ kind: 'user-choice', label: again }],
          meta: {
            signature: { storageHash: signature.storageHash },
            expectedOriginStorageHash: plannedFrom,
          },
        },
      ),
    );
  }

  #checkOrigin(
    signature: ContractSignatureRecord | null,
    origin: SqlMigrationPlanContractInfo | null,
  ): Checked {
    if (origin === null) return okVoid();
    if (signature === null) {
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
    if (origin.profileHash !== undefined && signature.profileHash !== origin.profileHash) {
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
}

/**
 * @param versions The database's name and table of versions the runner checks the database against; MariaDB passes its own, and tests pass a table whose rows differ.
 */
export function createMysqlMigrationRunner(
  family: SqlControlFamilyInstance,
  versions: MysqlDatabaseVersions = mysqlDatabaseVersions,
): SqlMigrationRunner<MysqlPlanTargetDetails> {
  return new MysqlMigrationRunner(family, versions);
}
