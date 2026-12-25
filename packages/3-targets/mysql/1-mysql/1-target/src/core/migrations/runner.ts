import type { Contract, ContractSignatureRecord } from '@internal/contract/types';
import {
  checkDatabasePoliciesHeld,
  contractViewNamesByNamespace,
  ensureNoSpaceDeclaresReservedName,
  prismaTablesMissingFailure,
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
import type { SqlControlDriverInstance, SqlStorage } from '@internal/sql-contract/types';
import { SqlSchemaIR } from '@internal/sql-schema-ir/types';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError, isInvariantError } from '@internal/utils/invariant-error';
import { type NotOk, notOk, ok, okVoid, type Result } from '@internal/utils/result';
import { isStructuredError, type StructuredError } from '@internal/utils/structured-error';
import { mysqlError } from '../errors';
import {
  PRISMA_TABLE_NAMES,
  PRISMA_TABLES_LOCATIONS,
  type PrismaTableName,
} from '../prisma-tables';
import { isNoSuchTableError } from '../server-errors';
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
import { MYSQL_RESERVED_TABLES } from './reserved-tables';
import { variantRowsCondition } from './variant-rows';
import {
  alsoBrokenViewsNote,
  type BrokenViews,
  brokenViewsAdvice,
  RUNS_AGAIN_ADVICE,
  UNCHECKED_VIEW_ADVICE,
} from './view-advice';
import { declaredViewNamed } from './view-planning';

type Options = SqlMigrationRunnerExecuteOptions<MysqlPlanTargetDetails>;
type Driver = SqlControlDriverInstance<string>;
type Checked = Result<void, SqlMigrationRunnerFailure>;

interface AppliedOperations {
  readonly result: Checked;
  readonly executed: readonly Op[];
  readonly executedCount: number;
}

/** Declared views by name, each with the server's reason. */
type Views = ReadonlyMap<string, string>;

interface ViewStates {
  readonly unreadable: Views;
  /** Those the server didn't let Prisma look at. */
  readonly unchecked: Views;
}

/** What a run needs to notice the views it breaks. */
interface ViewsRun {
  readonly before: ViewStates;
  /** Whether `db migrate` runs, and not `db init` or `db update`, whose operations are in no migration of the application. */
  readonly appliesMigrations: boolean;
  /** The spaces of the run up to the one that is applied now. */
  readonly spaces: readonly Options[];
}

function declaresViews(contract: Contract<SqlStorage>): boolean {
  return [...contractViewNamesByNamespace(contract).values()].some((names) => names.length > 0);
}

function migrationDirectories({ migrationEdges }: Options): readonly string[] {
  return migrationEdges.flatMap(({ dirName, operationCount }) =>
    dirName === '' || operationCount === 0 ? [] : [dirName],
  );
}

function isObserved({ spaces }: ViewsRun, name: string): boolean {
  return spaces.some(
    ({ destinationContract }) =>
      declaredViewNamed(destinationContract, name)?.control === 'observed',
  );
}

function brokenViewsOf(views: ViewsRun, broken: Views): BrokenViews {
  const names = [...broken.keys()];
  return {
    sqlNames: names.map(quoteIdentifier),
    observed: names.every((name) => isObserved(views, name)),
  };
}

function uncheckedFailure(
  views: readonly (readonly [name: string, reason: string])[],
  consequence: string,
): Result<never, SqlMigrationRunnerFailure> {
  const sqlNames = views.map(([name]) => quoteIdentifier(name));
  return runnerFailure(
    'MIGRATION.EXECUTION_FAILED',
    `Prisma can't tell whether ${sqlNames.join(', ')} works, so ${consequence}. ${views.map(([, reason]) => reason).join('; ')}.`,
    { why: UNCHECKED_VIEW_ADVICE, meta: { dependentViews: sqlNames } },
  );
}

/** Whether a later migration of the run follows the one that an operation is in. */
function hasLaterMigration({ migrationEdges }: Options, operationIndex: number): boolean {
  const last = migrationEdges.at(-1);
  const total = migrationEdges.reduce((sum, { operationCount }) => sum + operationCount, 0);
  return (
    migrationEdges.length > 1 && last !== undefined && operationIndex < total - last.operationCount
  );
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

/** The error with a further sentence after its own reason. */
function withAddedWhy<T extends StructuredError>(error: T, added: string | undefined): T {
  if (added === undefined) return error;
  const why = error.why?.replace(/\.$/, '');
  return Object.assign(error, { why: why === undefined ? added : `${why}. ${added}` });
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
 * The MySQL migration runner. MySQL commits every DDL statement as it runs, so no transaction can undo an apply: the runner applies one space at a time, checks each operation before and after it runs, verifies the space's schema with the caller's strictness (every space but the `_prisma` space, whose tables introspection hides and whose first migration checks their columns itself), and only then writes the space's signature and ledger entries, in one transaction. A failure leaves the spaces before it applied, and running the apply again skips what already holds. The whole apply holds the signature lock, which MySQL keeps for the session, so it is released on the same connection when the apply ends.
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
        const applied = await this.#applySpaces(driver, perSpaceOptions);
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
    const views = await this.#viewsBefore(options.driver, [options]);
    return (
      this.#uncheckedViewsFailure(views) ??
      this.#applySpace(options, { changedDatabase: false }, views)
    );
  }

  async #applySpaces(
    driver: Driver,
    perSpaceOptions: ReadonlyArray<Options>,
  ): Promise<MigrationRunnerResult> {
    const perSpaceResults: { space: string; value: SqlMigrationRunnerSuccessValue }[] = [];
    let changedBefore = false;
    let run: ViewsRun | undefined;
    for (const [index, spaceOptions] of perSpaceOptions.entries()) {
      const space = spaceOptions.space ?? spaceOptions.plan.spaceId;
      const progress: SpaceProgress = { changedDatabase: false };
      let result: Result<SqlMigrationRunnerSuccessValue, MigrationRunnerFailure>;
      let views: ViewsRun | undefined;
      try {
        if (index === 0) run = await this.#viewsBefore(driver, perSpaceOptions);
        views = run && { ...run, spaces: perSpaceOptions.slice(0, index + 1) };
        result =
          (index === 0 ? this.#uncheckedViewsFailure(run) : undefined) ??
          (await this.#applySpace({ ...spaceOptions, driver, space }, progress, views));
      } catch (error) {
        if (isInvariantError(error)) throw error;
        const databaseUnchanged = !changedBefore && !progress.changedDatabase;
        const alsoBroken = await this.#alsoBrokenViews(driver, views);
        if (isStructuredError(error)) {
          throw withSpaceFacts(withAddedWhy(error, alsoBroken), space, databaseUnchanged);
        }
        result = notOk(withAddedWhy(failureFromThrown(error), alsoBroken));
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

  async #applySpace(
    options: Options,
    progress: SpaceProgress,
    views: ViewsRun | undefined,
  ): Promise<SqlMigrationRunnerResult> {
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
    if (!applied.result.ok) {
      const alsoBroken = await this.#alsoBrokenViews(driver, views);
      return notOk(withAddedWhy(applied.result.failure, alsoBroken));
    }

    if (views !== undefined) {
      const broken = await this.#brokenViewsFailure(driver, views);
      if (broken !== undefined) return broken;
    }

    if (!isPrismaContractSpace(space)) {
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

  async #viewsBefore(driver: Driver, spaces: readonly Options[]): Promise<ViewsRun | undefined> {
    if (!spaces.some(({ destinationContract }) => declaresViews(destinationContract))) {
      return undefined;
    }
    return {
      before: await this.#viewStates(driver, spaces),
      appliesMigrations: spaces.every(({ migrationEdges }) =>
        migrationEdges.every(({ dirName }) => dirName !== ''),
      ),
      spaces,
    };
  }

  async #viewStates(driver: Driver, spaces: readonly Options[]): Promise<ViewStates> {
    const unreadable = new Map<string, string>();
    const unchecked = new Map<string, string>();
    for (const { destinationContract: contract } of spaces) {
      if (!declaresViews(contract)) continue;
      const schema = await this.family.introspect({ driver, contract });
      if (!(schema instanceof SqlSchemaIR)) continue;
      for (const view of Object.values(schema.views ?? {})) {
        if (view.unreadable !== undefined) unreadable.set(view.name, view.unreadable);
        if (view.unchecked !== undefined) unchecked.set(view.name, view.unchecked);
      }
    }
    return { unreadable, unchecked };
  }

  /** The refusal to begin a run whose check at the end can't succeed, because the server doesn't let Prisma look at an `external` view: what the run changed would stay. */
  #uncheckedViewsFailure(
    views: ViewsRun | undefined,
  ): Result<never, SqlMigrationRunnerFailure> | undefined {
    if (views === undefined) return undefined;
    const external = [...views.before.unchecked].filter(([name]) => !isObserved(views, name));
    return external.length === 0
      ? undefined
      : uncheckedFailure(external, 'the run has not started, because it could not be recorded');
  }

  /** The views that the run has broken so far: MySQL drops a table or a column under a view without an error. */
  async #brokenViews(
    driver: Driver,
    views: ViewsRun,
  ): Promise<{ readonly broken: Views; readonly unchecked: Views }> {
    const { unreadable, unchecked } = await this.#viewStates(driver, views.spaces);
    const { before } = views;
    const isNew = ([name]: readonly [string, string]) =>
      !before.unreadable.has(name) && !before.unchecked.has(name);
    return {
      broken: new Map([...unreadable].filter(isNew)),
      unchecked: new Map([...unchecked].filter(isNew)),
    };
  }

  /** What to add to the error of a run that stops for another reason. The next run finds the views broken and doesn't blame itself, so this is the only time that anybody hears of an `observed` one. Looking is an extra: when it fails, the first error stands alone. */
  async #alsoBrokenViews(driver: Driver, views: ViewsRun | undefined): Promise<string | undefined> {
    if (views === undefined) return undefined;
    try {
      const { broken } = await this.#brokenViews(driver, views);
      return broken.size === 0
        ? undefined
        : alsoBrokenViewsNote(brokenViewsOf(views, broken), [...broken.values()]);
    } catch {
      return undefined;
    }
  }

  /** The failure of a run after which a declared view can't be read, unless it couldn't be read before. It looks before each signature, because the signature of a space is final once it is written, and at the views of the spaces before it too, which a later space can break. */
  async #brokenViewsFailure(
    driver: Driver,
    views: ViewsRun,
  ): Promise<Result<never, SqlMigrationRunnerFailure> | undefined> {
    const { broken, unchecked } = await this.#brokenViews(driver, views);
    if (broken.size === 0) {
      return unchecked.size === 0
        ? undefined
        : uncheckedFailure([...unchecked], 'the database is not signed');
    }
    const named = brokenViewsOf(views, broken);
    const directories = views.spaces.flatMap(migrationDirectories);
    const migration = !views.appliesMigrations
      ? undefined
      : directories.length === 1
        ? `migration "${directories[0]}"`
        : 'the migration that breaks it';
    return runnerFailure(
      'MIGRATION.EXECUTION_FAILED',
      `The run leaves ${broken.size === 1 ? 'a view' : 'views'} that can't be read. ${[...broken.values()].join('; ')}.`,
      {
        why: brokenViewsAdvice(named, migration),
        meta: { dependentViews: named.sqlNames },
      },
    );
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
    for (const [index, operation] of operations.entries()) {
      options.callbacks?.onOperationStart?.(operation);
      try {
        if (runPostchecks && runIdempotency && (await this.#allHold(driver, operation.postcheck))) {
          executed.push(skipRecord(operation));
          continue;
        }
        const mayRunAgain =
          hasLaterMigration(options, index) &&
          (operation.id.startsWith('view.') || declaresViews(options.destinationContract));
        const stopHere = ({ failure }: NotOk<SqlMigrationRunnerFailure>) =>
          stop(notOk(withAddedWhy(failure, mayRunAgain ? RUNS_AGAIN_ADVICE : undefined)));
        if (runPrechecks) {
          const precheck = await this.#runChecks(driver, operation, 'precheck');
          if (!precheck.ok) return stopHere(precheck);
        }
        const execution = await this.#runSteps(driver, operation, progress);
        if (!execution.ok) return stopHere(execution);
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
                spaceId: plan.spaceId,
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
          destinationContractJson: edge.destinationContractJson,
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
