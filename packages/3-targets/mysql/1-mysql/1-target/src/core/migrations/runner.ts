import type { ContractSignatureRecord } from '@internal/contract/types';
import {
  checkDatabasePoliciesHeld,
  type MigrationOperationPolicy,
  prismaTablesMissingSummary,
  prismaTablesMissingWhy,
  prismaTablesMoveUnfinishedWhy,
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
} from '@internal/family-sql/control';
import {
  type BlockingObject,
  type DatabasePolicies,
  failedPostcheckWhy,
  failedPrecheckWhy,
  isPrismaSpace,
  type MigrationRunnerFailure,
  type MigrationRunnerResult,
  migrationRunnerFailure,
  PRISMA_SPACE_ID,
  schemaCheckWhy,
  withDatabaseUnchanged,
  withFailingSpace,
} from '@internal/framework-components/control';
import type { SqlControlDriverInstance } from '@internal/sql-contract/types';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError, isInvariantError } from '@internal/utils/invariant-error';
import { notOk, ok, okVoid, type Result } from '@internal/utils/result';
import { isStructuredError, type StructuredError } from '@internal/utils/structured-error';
import { mysqlError } from '../errors';
import {
  PRISMA_TABLE_NAMES,
  PRISMA_TABLES_LOCATIONS,
  RELEASE_CANDIDATE_TABLE_NAMES,
} from '../prisma-tables';
import { withSignatureLock } from '../signature-lock';
import { quoteIdentifier } from '../sql-utils';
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
import type { Op } from './operations';
import type { MysqlPlanTargetDetails } from './planner-target-details';
import { readMysqlOperations } from './read-operations';
import { RESERVED_TABLE_WHY, reservedTableSummary, reservedTableUses } from './reserved-tables';

type Options = SqlMigrationRunnerExecuteOptions<MysqlPlanTargetDetails>;
type Driver = SqlControlDriverInstance<string>;
type Checked = Result<void, SqlMigrationRunnerFailure>;

interface AppliedOperations {
  readonly result: Checked;
  readonly executed: readonly Op[];
  readonly executedCount: number;
}

/** Whether a space's apply has changed the database so far; it stays set however the apply ends, a thrown error included. */
interface SpaceProgress {
  changedDatabase: boolean;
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

/** The structured error thrown while a space applied, keeping its code, advice and docs link, with the space and whether the database changed added to its facts. */
function withSpaceFacts<T extends StructuredError>(
  error: T,
  failingSpace: string,
  databaseUnchanged: boolean,
): T {
  return Object.assign(error, { meta: { ...(error.meta ?? {}), failingSpace, databaseUnchanged } });
}

/** Refuses, before any space runs, a space other than `_prisma` whose destination contract declares a table reserved for Prisma's own records; the planner refuses such a contract too, so this stops only migrations planned before that, or written by hand. */
function ensureNoSpaceDeclaresReservedTable(perSpaceOptions: ReadonlyArray<Options>): void {
  for (const spaceOptions of perSpaceOptions) {
    const space = spaceOptions.space ?? spaceOptions.plan.spaceId;
    const [table] = reservedTableUses(space, spaceOptions.destinationContract.storage);
    if (table === undefined) continue;
    throw mysqlError('MIGRATION.CONTRACT_SPACE_VIOLATION', reservedTableSummary(table), {
      why: RESERVED_TABLE_WHY,
      meta: { space, table },
    });
  }
}

/** Whether `prisma_signatures` has the `_prisma` space's row, which the space's first migration has written once the move from the release candidates' tables has finished. A release candidate's table seen after that was created again by a release candidate's tool. */
async function prismaSpaceRowExists(driver: Driver): Promise<boolean> {
  const { rows } = await driver.query(
    "SELECT EXISTS (SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'prisma_signatures' AND LOWER(COLUMN_NAME) = 'space') AS result",
  );
  if (!stepHolds(rows)) return false;
  return stepHolds(
    (
      await driver.query(
        `SELECT EXISTS (SELECT 1 FROM ${quoteIdentifier(PRISMA_TABLE_NAMES.signatures)} WHERE ${quoteIdentifier('space')} = ?) AS result`,
        [PRISMA_SPACE_ID],
      )
    ).rows,
  );
}

function releaseCandidateTablesNamed(tables: readonly string[]): string {
  const quoted = tables.map((table) => `\`${table}\``);
  return quoted.length === 1
    ? `the table ${quoted[0]}`
    : `the tables ${quoted.slice(0, -1).join(', ')} and ${quoted.at(-1)}`;
}

function releaseCandidateTablesLeftSummary(left: readonly string[]): string {
  const listed =
    left.length > 1 ? `${left.slice(0, -1).join(', ')} and ${left.at(-1)}` : (left[0] ?? '');
  return `Prisma's own tables are not up to date in this database: the release candidates' ${listed} ${left.length > 1 ? 'are' : 'is'} still there, so moving them into Prisma's tables has not finished.`;
}

function stepHolds(rows: readonly Record<string, unknown>[]): boolean {
  const value = rows[0] === undefined ? undefined : Object.values(rows[0])[0];
  if (typeof value === 'string') return value !== '0' && value.length > 0;
  return Boolean(value);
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
 * The MySQL migration runner. MySQL commits every DDL statement as it runs, so no transaction can undo an apply: the runner applies one space at a time, checks each operation before and after it runs, verifies the space's schema with the caller's strictness (every space but the `_prisma` space, whose tables introspection hides and whose first migration checks their columns itself), and only then writes the space's signature and ledger entries, in one transaction. A failure leaves the spaces before it applied, and running the apply again skips what already holds. The whole apply holds the signature lock, which MySQL keeps for the session, so it is released on the same connection when the apply ends.
 */
class MysqlMigrationRunner implements SqlMigrationRunner<MysqlPlanTargetDetails> {
  constructor(private readonly family: SqlControlFamilyInstance) {}

  async execute(options: {
    readonly driver: Driver;
    readonly perSpaceOptions: ReadonlyArray<Options>;
    readonly expectedDatabasePolicies?: DatabasePolicies;
  }): Promise<MigrationRunnerResult> {
    const { driver, perSpaceOptions, expectedDatabasePolicies } = options;
    if (perSpaceOptions.length === 0) return ok({ perSpaceResults: [] });
    ensureNoSpaceDeclaresReservedTable(perSpaceOptions);
    return withSignatureLock(
      driver,
      async () => {
        if (expectedDatabasePolicies !== undefined) {
          const policiesCheck = await checkDatabasePoliciesHeld(
            this.family,
            driver,
            expectedDatabasePolicies,
          );
          if (!policiesCheck.ok) return notOk(withDatabaseUnchanged(policiesCheck.failure, true));
        }
        return this.#applySpaces(driver, perSpaceOptions);
      },
      (result) => result.ok,
    );
  }

  async executeOnConnection(options: Options): Promise<SqlMigrationRunnerResult> {
    return this.#applySpace(options, { changedDatabase: false });
  }

  async #applySpaces(
    driver: Driver,
    perSpaceOptions: ReadonlyArray<Options>,
  ): Promise<MigrationRunnerResult> {
    const perSpaceResults: { space: string; value: SqlMigrationRunnerSuccessValue }[] = [];
    let changedBefore = false;
    for (const spaceOptions of perSpaceOptions) {
      const space = spaceOptions.space ?? spaceOptions.plan.spaceId;
      const progress: SpaceProgress = { changedDatabase: false };
      let result: Result<SqlMigrationRunnerSuccessValue, MigrationRunnerFailure>;
      try {
        result = await this.#applySpace({ ...spaceOptions, driver, space }, progress);
      } catch (error) {
        if (isInvariantError(error)) throw error;
        const databaseUnchanged = !changedBefore && !progress.changedDatabase;
        if (isStructuredError(error)) throw withSpaceFacts(error, space, databaseUnchanged);
        result = notOk(failureFromThrown(error));
      }
      if (!result.ok) {
        return notOk(
          withFailingSpace(
            withDatabaseUnchanged(result.failure, !changedBefore && !progress.changedDatabase),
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
        { meta: { space: options.space, planSpaceId: options.plan.spaceId } },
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

    if (!isPrismaSpace(space)) {
      const tablesCheck = await this.#ensurePrismaTablesExist(driver);
      if (!tablesCheck.ok) return tablesCheck;
    }
    const existingSignature = await this.family.readSignature({ driver, space });
    const originCheck = this.#checkOrigin(existingSignature, options.plan.origin ?? null);
    if (!originCheck.ok) return originCheck;

    const isSelfEdge = options.plan.origin?.storageHash === options.plan.destination.storageHash;
    const atDestination =
      existingSignature !== null &&
      existingSignature.storageHash === options.plan.destination.storageHash &&
      (options.plan.destination.profileHash === undefined ||
        existingSignature.profileHash === options.plan.destination.profileHash);
    const skipOperations = atDestination && options.plan.origin != null && !isSelfEdge;

    const applied: AppliedOperations = skipOperations
      ? { result: okVoid(), executed: [], executedCount: 0 }
      : await this.#applyOperations(driver, options, operations, progress);
    if (!applied.result.ok) return applied.result;

    if (!isPrismaSpace(space)) {
      const verified = await this.#verifySchema(driver, options);
      if (!verified.ok) return verified;
    }

    const existingInvariants = new Set(existingSignature?.invariants ?? []);
    const incomingIsSubsetOfExisting = options.plan.providedInvariants.every((id) =>
      existingInvariants.has(id),
    );
    const isSelfEdgeNoOp = isSelfEdge && applied.executedCount === 0 && incomingIsSubsetOfExisting;
    const onlyPolicies =
      applied.executedCount === 0 && atDestination && incomingIsSubsetOfExisting
        ? options.databasePolicies
        : undefined;
    if (onlyPolicies !== undefined) {
      await this.#recordPoliciesOnly(driver, onlyPolicies, progress);
    } else if (!isSelfEdgeNoOp || options.databasePolicies !== undefined) {
      const written = await this.#writeSignatureAndLedger(
        driver,
        options,
        existingSignature,
        isSelfEdgeNoOp ? undefined : applied.executed,
        progress,
      );
      if (!written.ok) return written;
    }
    return runnerSuccess({
      operationsPlanned: operations.length,
      operationsExecuted: applied.executedCount,
    });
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
   * The target's `_prisma` contract space creates the tables the runner writes. Without them a space's operations would run, and stay applied, and its signature write would then fail; on a database a release candidate set up, the runner would read no row and plan from an empty database. A release candidate's table left beside them means the space's first migration stopped part way, MySQL having committed each statement it ran, so the rows the runner would read may not have moved yet.
   */
  async #ensurePrismaTablesExist(driver: Driver): Promise<Checked> {
    const tables: readonly string[] = Object.values(PRISMA_TABLE_NAMES);
    const releaseCandidateTables: readonly string[] = Object.values(RELEASE_CANDIDATE_TABLE_NAMES);
    const names = [...tables, ...releaseCandidateTables];
    const { rows } = await driver.query<{ readonly name: string }>(
      `SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE' AND TABLE_NAME IN (${names.map(() => '?').join(', ')})`,
      names,
    );
    const found = new Set(rows.map((row) => String(row.name)));
    const missing = tables.filter((table) => !found.has(table));
    const present = releaseCandidateTables.filter((table) => found.has(table));
    const moved =
      present.length > 0 &&
      found.has(PRISMA_TABLE_NAMES.signatures) &&
      (await prismaSpaceRowExists(driver));
    const left = moved ? [] : present;
    if (left.length === 0 && missing.length === 0) return okVoid();
    const meta = { signatureLocation: this.family.signatureLocation };
    if (left.length > 0 && missing.length < tables.length) {
      return runnerFailure(
        'MIGRATION.PRISMA_TABLES_MISSING',
        releaseCandidateTablesLeftSummary(left),
        {
          why: prismaTablesMoveUnfinishedWhy({
            ...PRISMA_TABLES_LOCATIONS,
            releaseCandidateLocation: releaseCandidateTablesNamed(left),
          }),
          meta,
        },
      );
    }
    return runnerFailure('MIGRATION.PRISMA_TABLES_MISSING', prismaTablesMissingSummary(missing), {
      why: prismaTablesMissingWhy(PRISMA_TABLES_LOCATIONS),
      meta,
    });
  }

  async #applyOperations(
    driver: Driver,
    options: Options,
    operations: readonly Op[],
    progress: SpaceProgress,
  ): Promise<AppliedOperations> {
    const checks = options.executionChecks;
    const runPrechecks = checks?.prechecks !== false;
    const runPostchecks = checks?.postchecks !== false;
    const runIdempotency = checks?.idempotencyChecks !== false;
    const executed: Op[] = [];
    let executedCount = 0;
    const stop = (result: Checked): AppliedOperations => ({ result, executed, executedCount });
    for (const operation of operations) {
      options.callbacks?.onOperationStart?.(operation);
      try {
        if (runPostchecks && runIdempotency && (await this.#allHold(driver, operation.postcheck))) {
          executed.push(skipRecord(operation));
          continue;
        }
        if (runPrechecks) {
          const precheck = await this.#runChecks(driver, operation, 'precheck');
          if (!precheck.ok) return stop(precheck);
        }
        const execution = await this.#runSteps(driver, operation, progress);
        if (!execution.ok) return stop(execution);
        executedCount += 1;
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
      if (!stepHolds((await driver.query(step.sql, step.params ?? [])).rows)) return false;
    }
    return true;
  }

  async #runChecks(
    driver: Driver,
    operation: Op,
    phase: 'precheck' | 'postcheck',
  ): Promise<Checked> {
    for (const step of operation[phase]) {
      if (stepHolds((await driver.query(step.sql, step.params ?? [])).rows)) continue;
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

  /** What depends on each table a check of `operation` guards against dropping, so one failed run names them all. */
  async #dependentsOfEveryTable(
    driver: Driver,
    operation: Op,
  ): Promise<readonly { readonly table: string; readonly objects: readonly BlockingObject[] }[]> {
    const found: { readonly table: string; readonly objects: readonly BlockingObject[] }[] = [];
    for (const check of operation.precheck) {
      const dependedOn = tableDependentsOf(check);
      if (dependedOn === undefined) continue;
      const { rows } = await driver.query<BlockingObject>(
        TABLE_DEPENDENTS_SQL,
        tableDependentsParams(dependedOn.table),
      );
      if (rows.length > 0) found.push({ table: dependedOn.table, objects: rows });
    }
    return found;
  }

  /** Runs an operation's steps, and records in `progress` each one that reached the database, which a DDL statement changes for good. */
  async #runSteps(driver: Driver, operation: Op, progress: SpaceProgress): Promise<Checked> {
    for (const step of operation.execute) {
      try {
        await driver.query(step.sql, step.params ?? []);
        progress.changedDatabase = true;
      } catch (error) {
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
    }
    return okVoid();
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

  async #writeSignatureAndLedger(
    driver: Driver,
    options: Options,
    existingSignature: ContractSignatureRecord | null,
    /** The operations to record in the ledger, or `undefined` when the run applied none to record. */
    executed: readonly Op[] | undefined,
    progress: SpaceProgress,
  ): Promise<Checked> {
    const { plan } = options;
    const destination = {
      storageHash: plan.destination.storageHash,
      profileHash:
        plan.destination.profileHash ??
        options.destinationContract.profileHash ??
        plan.destination.storageHash,
      invariants: plan.providedInvariants,
      ...ifDefined('databasePolicies', options.databasePolicies),
    };
    await driver.query('START TRANSACTION');
    try {
      if (existingSignature === null) {
        await this.family.initSignature({ driver, space: plan.spaceId, destination });
      } else {
        const swapped = await this.family.updateSignature({
          driver,
          space: plan.spaceId,
          expectedFrom: existingSignature.storageHash,
          destination,
        });
        if (!swapped) {
          await driver.query('ROLLBACK');
          const found = await this.family.readSignature({ driver, space: plan.spaceId });
          return runnerFailure(
            'MIGRATION.CONCURRENT_CHANGE',
            'The contract signature was modified by another process during migration execution.',
            {
              meta: {
                reason: 'storageHash',
                space: plan.spaceId,
                expectedStorageHash: existingSignature.storageHash,
                foundStorageHash: found?.storageHash ?? null,
                destinationStorageHash: plan.destination.storageHash,
              },
            },
          );
        }
      }
      if (executed !== undefined) await this.#writeLedger(driver, options, executed);
    } catch (error) {
      await driver.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
    progress.changedDatabase = true;
    await driver.query('COMMIT');
    return okVoid();
  }

  async #writeLedger(driver: Driver, options: Options, executed: readonly Op[]): Promise<void> {
    const { plan, migrationEdges } = options;
    const edgeOperations = migrationEdges.reduce((sum, edge) => sum + edge.operationCount, 0);
    if (edgeOperations !== plan.operations.length) {
      throw new InvariantError(
        `Ledger write: plan.operations length (${plan.operations.length}) does not match sum of migrationEdges operationCount (${edgeOperations})`,
      );
    }
    let offset = 0;
    for (const edge of migrationEdges) {
      const operations = executed.slice(offset, offset + edge.operationCount);
      offset += edge.operationCount;
      await this.family.writeLedgerEntry({
        driver,
        space: plan.spaceId,
        entry: {
          edgeId: `${edge.from}->${edge.to}`,
          from: edge.from,
          to: edge.to,
          migrationName: edge.dirName,
          migrationHash: edge.migrationHash,
          operations,
        },
      });
    }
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
            signatureStorageHash: signature.storageHash,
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
            signatureProfileHash: signature.profileHash,
            expectedOriginProfileHash: origin.profileHash,
          },
        },
      );
    }
    return okVoid();
  }
}

export function createMysqlMigrationRunner(
  family: SqlControlFamilyInstance,
): SqlMigrationRunner<MysqlPlanTargetDetails> {
  return new MysqlMigrationRunner(family);
}
