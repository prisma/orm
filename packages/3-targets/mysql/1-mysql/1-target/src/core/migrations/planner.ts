import { type Contract, UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import {
  type CallSubjects,
  exactName,
  NO_RENAMED_ORIGINS,
  plannerFailure,
  planVariantStorageMoves,
  reservedNameConflicts,
  type SqlMigrationPlanner,
  type SqlMigrationPlannerPlanOptions,
  type SqlPlannerConflict,
  type SqlPlannerFailureResult,
  StorageRenames,
  sqlTypeLookupsOf,
  subjectsOfCalls,
  type TableRenameByHand,
  variantStorageMoveNotice,
} from '@internal/family-sql/control';
import type { ExecuteRequestLowerer } from '@internal/family-sql/control-adapter';
import type { TargetBoundComponentDescriptor } from '@internal/framework-components/components';
import {
  diffSchemas,
  issueOutcome,
  type MigrationAccessChange,
  type MigrationDataLoss,
  type MigrationOperationPolicy,
  type MigrationPlanner,
  type MigrationScaffoldContext,
  type MigrationTemporaryValue,
  type PlanOrigin,
  type ResolvedMigrationStatement,
  type SchemaDiffIssue,
  type SchemaOwnership,
} from '@internal/framework-components/control';
import { RelationalSchemaNodeKind, SqlSchemaIR, SqlTableIR } from '@internal/sql-schema-ir/types';
import { blindCast } from '@internal/utils/casts';
import { mysqlError } from '../errors';
import { quoteIdentifier } from '../sql-utils';
import { mysqlContractToSchema } from './diff-database-schema';
import {
  coalesceSubtreeIssues,
  conflictForDisallowedCall,
  issueNode,
  planIssues,
} from './issue-planner';
import {
  DropColumnCall,
  DropTableCall,
  DropTableForViewCall,
  type MysqlOpFactoryCall,
  RawSqlCall,
  renameTableByHandOp,
  type ViewSqlCall,
} from './op-factory-call';
import {
  type MysqlMigrationTarget,
  TypeScriptRenderableMysqlMigration,
} from './planner-produced-mysql-migration';
import type { MysqlPlanTargetDetails } from './planner-target-details';
import { MYSQL_RESERVED_TABLES } from './reserved-tables';
import { requireNoVariantRows } from './variant-rows';
import { declaredViewNamed, declaresManagedTableNamed, planMysqlViews } from './view-planning';
import { isViewIssue, withMysqlViewAdvice } from './view-types';

export type MysqlPlanResult<TargetId extends string = 'mysql'> =
  | {
      readonly kind: 'success';
      readonly plan: TypeScriptRenderableMysqlMigration<TargetId>;
      readonly appliedStatements: readonly [];
      readonly dataLoss: readonly MigrationDataLoss[];
      readonly accessChanges: readonly MigrationAccessChange[];
      readonly temporaryValues: readonly MigrationTemporaryValue[];
      readonly warnings?: readonly SqlPlannerConflict[];
    }
  | SqlPlannerFailureResult;

function tableRenameByHand(targetId: string): TableRenameByHand {
  return {
    renderTableRename: (rename) =>
      new RawSqlCall(renameTableByHandOp(rename.from, rename.to, targetId)).renderTypeScript(),
    tableRenameByHand: (rename) => [
      `RENAME TABLE ${quoteIdentifier(rename.from)} TO ${quoteIdentifier(rename.to)}`,
    ],
  };
}

function tableTarget(table: string, column?: string) {
  return {
    storageName: column === undefined ? table : `${table}.${column}`,
    table: { namespaceId: UNBOUND_NAMESPACE_ID, table, column },
  };
}

function callSubjects(call: MysqlOpFactoryCall | ViewSqlCall | DropTableForViewCall): CallSubjects {
  const dataLoss =
    call instanceof DropTableCall || call instanceof DropTableForViewCall
      ? [{ ...tableTarget(call.tableName), loss: 'drop' as const }]
      : call instanceof DropColumnCall
        ? [{ ...tableTarget(call.tableName, call.columnName), loss: 'drop' as const }]
        : [];
  return { operationCount: 1, label: call.label, dataLoss, accessChanges: [], temporaryValues: [] };
}

/** Whether `issue` is an extra table some contract space owns, which this space must leave alone. */
function isTableOwnedElsewhere(issue: SchemaDiffIssue, ownership: SchemaOwnership): boolean {
  if (issueOutcome(issue) !== 'not-expected') return false;
  if (issueNode(issue)?.nodeKind !== RelationalSchemaNodeKind.table) return false;
  const table = issue.path[1];
  return (
    table !== undefined &&
    ownership.declaresEntity({
      namespaceId: UNBOUND_NAMESPACE_ID,
      entityKind: 'table',
      entityName: table,
    })
  );
}

/**
 * Whether an issue is an extra table that has the name of a view this contract declares and that the origin contract doesn't declare as Prisma's to manage. Someone else put such a table there, and dropping it would lose its rows. On a server that ignores letter case the two names can differ in it: introspection then says that the view's name is taken. A managed table of the origin became a view, and is dropped as any table the contract no longer declares.
 */
function isUnmanagedTableUnderViewName(
  issue: SchemaDiffIssue,
  { contract, fromContract }: SqlMigrationPlannerPlanOptions,
  { views = {} }: SqlSchemaIR,
): boolean {
  const node = issueNode(issue);
  if (issueOutcome(issue) !== 'not-expected' || !(node instanceof SqlTableIR)) return false;
  const hasNameOfView =
    declaredViewNamed(contract, node.name) !== undefined ||
    Object.values(views).some(
      ({ name, occupiedBy }) =>
        occupiedBy !== undefined && name.toLowerCase() === node.name.toLowerCase(),
    );
  return hasNameOfView && !declaresManagedTableNamed(fromContract, node.name);
}

/**
 * The MySQL migration planner, for MySQL or a target that extends it. It diffs the contract's schema against the live one and plans creating and dropping tables, columns, indexes, unique constraints and foreign keys. For a view it leaves a step for the user's SQL, or refuses, as `planMysqlViews` says. Every other change, and every statement such as a rename, is refused with a conflict that says it is not yet supported on MySQL.
 */
export class MysqlMigrationPlanner<TargetId extends string = 'mysql'>
  implements SqlMigrationPlanner<MysqlPlanTargetDetails>, MigrationPlanner<'sql', TargetId>
{
  readonly #lowerer: ExecuteRequestLowerer;
  readonly #target: MysqlMigrationTarget<TargetId>;

  constructor(lowerer: ExecuteRequestLowerer, target: MysqlMigrationTarget<TargetId>) {
    this.#lowerer = lowerer;
    this.#target = target;
  }

  plan(options: {
    readonly contract: unknown;
    readonly schema: unknown;
    readonly policy: MigrationOperationPolicy;
    readonly fromContract: Contract | null;
    readonly origin: PlanOrigin | null;
    readonly statements: readonly ResolvedMigrationStatement[];
    readonly frameworkComponents: ReadonlyArray<TargetBoundComponentDescriptor<'sql', string>>;
    readonly spaceId: string;
    readonly ownership?: SchemaOwnership;
    readonly snapshotsImportPath: string;
  }): MysqlPlanResult<TargetId> {
    return this.#planSql(
      blindCast<
        SqlMigrationPlannerPlanOptions,
        'the CLI hands the MySQL planner a SQL contract and the schema MySQL introspection or contractToSchema built'
      >(options),
    );
  }

  emptyMigration(
    context: MigrationScaffoldContext,
    spaceId: string,
  ): TypeScriptRenderableMysqlMigration<TargetId> {
    return new TypeScriptRenderableMysqlMigration({
      calls: [],
      meta: { from: context.fromHash, to: context.toHash },
      spaceId,
      snapshotsImportPath: context.snapshotsImportPath,
      lowerer: this.#lowerer,
      target: this.#target,
    });
  }

  #planSql(options: SqlMigrationPlannerPlanOptions): MysqlPlanResult<TargetId> {
    if (!options.policy.allowedOperationClasses.includes('additive')) {
      return plannerFailure([
        {
          kind: 'MIGRATION.POLICY_VIOLATION',
          summary: 'Migration planner requires additive operations be allowed',
          why: 'The planner requires the "additive" operation class to be allowed in the policy.',
        },
      ]);
    }
    const reservedTables = reservedNameConflicts(
      options.spaceId,
      options.contract.storage,
      options.fromContract,
      MYSQL_RESERVED_TABLES,
    );
    if (reservedTables.length > 0) return plannerFailure(reservedTables);
    const [statement] = options.statements;
    if (statement !== undefined) {
      return plannerFailure([statementNotYetSupported(statement)]);
    }
    if (!(options.schema instanceof SqlSchemaIR)) {
      throw mysqlError(
        'CONTRACT.TARGET_MISMATCH',
        'The MySQL and MariaDB planner received a schema tree that neither their introspection nor contractToSchema built.',
      );
    }
    const types = sqlTypeLookupsOf(options.frameworkComponents);
    const expected = mysqlContractToSchema(options.contract, types);
    const actual = options.schema;
    const allowed = options.policy.allowedOperationClasses;
    const strict = allowed.includes('widening') || allowed.includes('destructive');
    const { ownership } = options;
    const allIssues = diffSchemas(expected, actual);
    const issues = coalesceSubtreeIssues(allIssues.filter((issue) => !isViewIssue(issue))).filter(
      (issue) =>
        !isUnmanagedTableUnderViewName(issue, options, actual) &&
        (strict || issueOutcome(issue) !== 'not-expected') &&
        (ownership === undefined || !isTableOwnedElsewhere(issue, ownership)),
    );
    const planned = planIssues({ issues, expected, actual, policy: options.policy });
    if (!planned.ok) return plannerFailure(planned.failure);
    const variantMoves = planVariantStorageMoves(options);
    const views = planMysqlViews({
      contract: options.contract,
      fromContract: options.fromContract,
      schema: actual,
      viewIssues: withMysqlViewAdvice(allIssues.filter(isViewIssue), options.frameworkComponents),
      expected,
      originTree: () => mysqlContractToSchema(options.fromContract, types),
      calls: [
        ...variantMoves.map(
          (move) => new RawSqlCall(requireNoVariantRows(move, this.#target.targetId)),
        ),
        ...planned.value,
      ],
      targetId: this.#target.targetId,
    });
    const refusedSteps = [...views.drops, ...views.steps].filter(
      (step) => !allowed.includes(step.operationClass),
    );
    if (views.conflicts.length > 0 || refusedSteps.length > 0) {
      return plannerFailure([
        ...views.conflicts,
        ...refusedSteps.map((step) => conflictForDisallowedCall(step, allowed)),
      ]);
    }
    const calls = [...views.drops, ...views.calls, ...views.steps, ...views.checks];
    const warnings = [
      ...variantMoves.map(variantStorageMoveNotice),
      ...views.removedWarnings,
      ...views.differenceWarnings,
    ];
    return {
      kind: 'success',
      plan: new TypeScriptRenderableMysqlMigration({
        calls,
        meta: {
          from: options.origin?.storageHash ?? null,
          to: options.contract.storage.storageHash,
        },
        spaceId: options.spaceId,
        snapshotsImportPath: options.snapshotsImportPath,
        destination: {
          storageHash: options.contract.storage.storageHash,
          ...(options.contract.profileHash === undefined
            ? {}
            : { profileHash: options.contract.profileHash }),
        },
        lowerer: this.#lowerer,
        target: this.#target,
      }),
      appliedStatements: [],
      ...subjectsOfCalls(calls.map(callSubjects), {
        fromContract: options.fromContract,
        contract: options.contract,
        origins: NO_RENAMED_ORIGINS,
        storageRenames:
          options.fromContract === null
            ? undefined
            : new StorageRenames([], options.fromContract, options.contract, exactName),
        byHand: tableRenameByHand(this.#target.targetId),
        removedVariants: [],
        movedVariants: variantMoves.map(({ model }) => model),
      }),
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  }
}

function statementNotYetSupported(statement: ResolvedMigrationStatement): SqlPlannerConflict {
  return {
    kind: 'MIGRATION.STATEMENT_REFUSED',
    summary: `A ${statement.kind} statement is not yet supported by the migration planner`,
    why: 'The migration planner plans no rename, conversion or backfill yet. Plan the change without the statement, or write it by hand in a migration of its own with `migration new`.',
    refusedStatement: statement,
  };
}

export function createMysqlMigrationPlanner<TargetId extends string>(
  lowerer: ExecuteRequestLowerer,
  target: MysqlMigrationTarget<TargetId>,
): MysqlMigrationPlanner<TargetId> {
  return new MysqlMigrationPlanner(lowerer, target);
}
