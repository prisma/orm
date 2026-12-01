import type { Contract } from '@internal/contract/types';
import type {
  ForeignKeyChecksByHand,
  MigrationOperationPolicy,
  PlannedStatements,
  SqlMigrationPlanner,
  SqlMigrationPlannerPlanOptions,
  SqlPlannerConflict,
  SqlPlannerFailureResult,
} from '@internal/family-sql/control';
import {
  appliedStatementsInOrder,
  backfillOfDefaultedField,
  columnTakesTemporaryValue,
  detectTableNameCaseChanges,
  extractCodecControlHooks,
  fieldStatementColumns,
  planFieldEventCalls,
  plannerFailure,
  planStatements,
  planStoredRewrites,
  sqlTypeLookupsOf,
  subjectsOfCalls,
} from '@internal/family-sql/control';
import type { ExecuteRequestLowerer } from '@internal/family-sql/control-adapter';
import type { TargetBoundComponentDescriptor } from '@internal/framework-components/components';
import type {
  AppliedMigrationStatement,
  MigrationAccessChange,
  MigrationDataLoss,
  MigrationPlanner,
  MigrationScaffoldContext,
  MigrationTemporaryValue,
  PlanOrigin,
  ResolvedMigrationStatement,
  SchemaDiffIssue,
  SchemaOwnership,
} from '@internal/framework-components/control';
import { isRenameStatement, issueOutcome } from '@internal/framework-components/control';
import { UNBOUND_NAMESPACE_ID } from '@internal/framework-components/ir';
import {
  RelationalSchemaNodeKind,
  type SqlIndexIR,
  type SqlSchemaIR,
  SqlTableIR,
} from '@internal/sql-schema-ir/types';
import { ok, type Result } from '@internal/utils/result';
import { sqliteColumnDependents } from './column-dependents';
import { buildSqlitePlanDiff, sqliteActualSchema } from './diff-database-schema';
import { indexNameCaseChange, pairIndexReplacements } from './index-replacements';
import {
  coalesceSubtreeIssues,
  conflictForDisallowedCall,
  issueNode,
  planIssues,
  tableSpecFromNode,
} from './issue-planner';
import {
  DeleteEveryRowCall,
  DropColumnCall,
  DropIndexCall,
  RecreateTableCall,
  type RemoveStoredValueCall,
  type SqliteOpFactoryCall,
} from './op-factory-call';
import { sqliteCallSubjects } from './operation-subjects';
import { sqliteIndexSpec } from './operations/shared';
import {
  type SqliteMigrationDestinationInfo,
  TypeScriptRenderableSqliteMigration,
} from './planner-produced-sqlite-migration';
import { sqlitePlannerStrategies } from './planner-strategies';
import type { SqlitePlanTargetDetails } from './planner-target-details';
import { RESERVED_TABLE_WHY, reservedTableSummary, reservedTableUses } from './reserved-tables';
import { sqliteSchemaTables } from './schema-tables';
import {
  sqliteStoredKeyCalls,
  sqliteStoredKeyFillCalls,
  sqliteStoredValueCallClasses,
  sqliteStoredValueCalls,
  sqliteVariantRowCalls,
} from './stored-value-calls';
import {
  renameTableByHandStatements,
  renderRenameTableCall,
  sqliteColumnRenameCall,
  sqliteTableRenameByHand,
  sqliteTableRenameCall,
} from './table-rename-calls';
import {
  columnIsReferenced,
  createWorkingSchema,
  tableWithoutColumn,
  type WorkingSchemaCall,
} from './working-schema';

export function createSqliteMigrationPlanner(
  lowerer: ExecuteRequestLowerer,
): SqliteMigrationPlanner {
  return new SqliteMigrationPlanner(lowerer);
}

export type SqlitePlanResult =
  | {
      readonly kind: 'success';
      readonly plan: TypeScriptRenderableSqliteMigration;
      readonly appliedStatements: readonly AppliedMigrationStatement[];
      readonly dataLoss: readonly MigrationDataLoss[];
      readonly accessChanges: readonly MigrationAccessChange[];
      readonly temporaryValues: readonly MigrationTemporaryValue[];
    }
  | SqlPlannerFailureResult;

/**
 * SQLite migration planner — a thin wrapper over `planIssues`.
 *
 * `plan()` diffs the live schema against the target contract via the one
 * differ (`buildSqlitePlanDiff`, producing node-typed `SchemaDiffIssue[]`)
 * and delegates to `planIssues` with the registered strategies. Strategies
 * absorb groups of related issues into composite recipes (e.g. recreating a
 * table to apply type/nullability/default/constraint changes at once);
 * anything not absorbed by a strategy flows through `mapNodeIssueToCall` in
 * the issue planner as a one-off call.
 *
 * FK-backing indexes are already merged into the expected table node's
 * `indexes` at derivation (`contractToSchemaIR`'s `convertTable`), so
 * `mapNodeIssueToCall` handles them uniformly alongside user-declared
 * indexes — no separate expansion step in the planner.
 */

/**
 * SQLite cannot drop a foreign key of a table or add one to it without rebuilding the table, and
 * checks foreign keys only on a connection that turns them on.
 */
const SQLITE_FOREIGN_KEY_CHECKS_BY_HAND: ForeignKeyChecksByHand = {
  off: 'turn off foreign key checks with `PRAGMA foreign_keys = OFF` (outside a transaction: SQLite ignores it inside one)',
  on: [
    'turn them on again with `PRAGMA foreign_keys = ON`',
    'run `PRAGMA foreign_key_check`, which lists every row that refers to no row',
  ],
  enforcedWhen:
    'with foreign key checks on (`PRAGMA foreign_keys = ON`; SQLite starts each connection with them off)',
};

export class SqliteMigrationPlanner
  implements SqlMigrationPlanner<SqlitePlanTargetDetails>, MigrationPlanner<'sql', 'sqlite'>
{
  readonly #lowerer: ExecuteRequestLowerer;

  constructor(lowerer: ExecuteRequestLowerer) {
    this.#lowerer = lowerer;
  }

  plan(options: {
    readonly contract: unknown;
    readonly schema: unknown;
    readonly policy: MigrationOperationPolicy;
    /**
     * The "from" contract (state the planner assumes the database starts at),
     * or `null` for reconciliation flows.
     *
     * Typed as the framework `Contract | null` to satisfy the
     * `MigrationPlanner` interface contract; `planSql` narrows to the SQL
     * shape via `SqlMigrationPlannerPlanOptions`.
     */
    readonly fromContract: Contract | null;
    /** The origin the produced plan asserts: its `describe().from` and `origin`. */
    readonly origin: PlanOrigin | null;
    readonly statements: readonly ResolvedMigrationStatement[];
    readonly frameworkComponents: ReadonlyArray<TargetBoundComponentDescriptor<'sql', string>>;
    /**
     * Contract space this plan applies to. Stamped onto the produced
     * {@link TypeScriptRenderableSqliteMigration.spaceId} so the runner keys
     * the signature row by the right space.
     */
    readonly spaceId: string;
    /**
     * Ownership oracle over the contract-space composition — see
     * {@link SqlMigrationPlannerPlanOptions.ownership}.
     */
    readonly ownership?: SchemaOwnership;
    /**
     * POSIX-relative path from the migration package dir to
     * `migrations/snapshots` — see
     * {@link SqlMigrationPlannerPlanOptions.snapshotsImportPath}.
     */
    readonly snapshotsImportPath: string;
  }): SqlitePlanResult {
    return this.planSql(options as SqlMigrationPlannerPlanOptions);
  }

  emptyMigration(
    context: MigrationScaffoldContext,
    spaceId: string,
  ): TypeScriptRenderableSqliteMigration {
    return new TypeScriptRenderableSqliteMigration(
      [],
      {
        from: context.fromHash,
        to: context.toHash,
      },
      spaceId,
      context.snapshotsImportPath,
      undefined,
      this.#lowerer,
    );
  }

  private planSql(options: SqlMigrationPlannerPlanOptions): SqlitePlanResult {
    const policyResult = this.ensureAdditivePolicy(options.policy);
    if (policyResult) return policyResult;
    const reservedTables = reservedTableUses(options.spaceId, options.contract.storage);
    if (reservedTables.length > 0) {
      return plannerFailure(
        reservedTables.map(
          (table): SqlPlannerConflict => ({
            kind: 'unsupportedOperation',
            summary: reservedTableSummary(table),
            why: RESERVED_TABLE_WHY,
            location: { entityKind: 'table', entityName: table },
          }),
        ),
      );
    }

    const statements = this.planStatements(options);
    if (!statements.ok) return plannerFailure([statements.failure]);
    const {
      expected,
      actual,
      issues: diffIssues,
    } = this.collectSchemaIssues(options, statements.value.schema);
    const replacedIndexes = pairIndexReplacements(diffIssues, indexNameCaseChange);
    const disallowedIndexCalls = replacedIndexes.calls.filter(
      (call) => !options.policy.allowedOperationClasses.includes(call.operationClass),
    );
    if (disallowedIndexCalls.length > 0) {
      return plannerFailure(
        disallowedIndexCalls.map((call) =>
          conflictForDisallowedCall(call, options.policy.allowedOperationClasses),
        ),
      );
    }
    const issues = diffIssues.filter((issue) => !replacedIndexes.consumed.has(issue));
    const caseChangeConflicts = detectTableNameCaseChanges({
      issues,
      tableOf: (issue) => {
        const node = issueNode(issue);
        return node instanceof SqlTableIR ? node : undefined;
      },
      namespaceIdOf: () => UNBOUND_NAMESPACE_ID,
      renameByHandStatements: renameTableByHandStatements,
      renameTableCall: renderRenameTableCall,
      contract: options.contract,
      defaultNamespaceId: UNBOUND_NAMESPACE_ID,
    });
    if (caseChangeConflicts.length > 0) {
      return plannerFailure(caseChangeConflicts);
    }
    const defaultedBackfill = backfillOfDefaultedField(
      options.statements,
      options.fromContract,
      options.contract,
    );
    if (defaultedBackfill !== undefined) {
      return plannerFailure([defaultedBackfill]);
    }
    const codecHooks = extractCodecControlHooks(options.frameworkComponents);
    const types = sqlTypeLookupsOf(options.frameworkComponents);
    const { codecLookup } = types;
    const storedRewrites = planStoredRewrites<SqliteOpFactoryCall, RemoveStoredValueCall>({
      statements: options.statements,
      fromContract: options.fromContract,
      contract: options.contract,
      tables: sqliteSchemaTables(statements.value.schema),
      types,
      policy: options.policy,
      storageRenames: statements.value.storageRenames,
      calls: {
        storedKeyCalls: sqliteStoredKeyCalls,
        storedKeyFillCalls: (fills) => sqliteStoredKeyFillCalls(fills),
        storedValueCalls: (rewrites) => sqliteStoredValueCalls(rewrites, codecLookup),
        variantRowCalls: (rewrites) => sqliteVariantRowCalls(rewrites, codecLookup),
        reusedTableCall: ({ table }) => new DeleteEveryRowCall(table),
        storedValueClasses: sqliteStoredValueCallClasses,
      },
    });
    if (!storedRewrites.ok) return plannerFailure([storedRewrites.failure]);
    const disallowedStoredValueCalls = storedRewrites.value.calls.filter(
      (call) => !options.policy.allowedOperationClasses.includes(call.operationClass),
    );
    if (disallowedStoredValueCalls.length > 0) {
      return plannerFailure(
        disallowedStoredValueCalls.map((call) =>
          conflictForDisallowedCall(call, options.policy.allowedOperationClasses),
        ),
      );
    }

    const result = planIssues({
      issues,
      expected,
      actual,
      policy: options.policy,
      frameworkComponents: options.frameworkComponents,
      statementColumns: fieldStatementColumns(options.statements, options.contract),
      originCodecId: (table, column) =>
        options.fromContract?.storage.namespaces[UNBOUND_NAMESPACE_ID]?.entries.table?.[table]
          ?.columns[column]?.codecId,
      takesTemporaryValue: (table, column) => {
        const storageTable =
          options.contract.storage.namespaces[UNBOUND_NAMESPACE_ID]?.entries.table?.[table];
        return storageTable !== undefined && columnTakesTemporaryValue(storageTable, column);
      },
      strategies: sqlitePlannerStrategies,
    });

    if (!result.ok) {
      return plannerFailure(result.failure);
    }

    // Codec lifecycle hook (T2.2): inline `onFieldEvent`-emitted ops after
    // structural DDL. Sub-spec § 5 fixes the ordering as
    // `structural → added → dropped → altered`, with within-group sorting by
    // `(tableName, fieldName)` deterministic for byte-stable re-emits.
    // Hook fires only at the application emitter — extension-space planning
    // (M2 R2) never reaches this helper.
    const fieldEventCalls = planFieldEventCalls({
      priorContract: options.origin === null ? null : options.fromContract,
      newContract: options.contract,
      codecHooks,
      tableRenames: statements.value.tableRenames,
      columnRenames: statements.value.columnRenames,
      dataTypes: sqlTypeLookupsOf(options.frameworkComponents).dataTypeLookup,
    });
    const fieldEventOps = fieldEventCalls.map(({ call }) => call);
    // Codec-emitted calls already conform to `OpFactoryCall` — render +
    // toOp + importRequirements ride directly through the same emit path
    // as structural ops, no `RawSqlCall` wrap.
    const calls = [
      ...statements.value.calls,
      ...storedRewrites.value.reusedTableCalls,
      ...replacedIndexes.calls,
      ...result.value.calls,
      ...storedRewrites.value.calls,
      ...fieldEventOps,
    ];

    const destination: SqliteMigrationDestinationInfo = {
      storageHash: options.contract.storage.storageHash,
      ...(options.contract.profileHash !== undefined
        ? { profileHash: options.contract.profileHash }
        : {}),
    };

    return {
      kind: 'success' as const,
      plan: new TypeScriptRenderableSqliteMigration(
        calls,
        {
          from: options.origin?.storageHash ?? null,
          to: options.contract.storage.storageHash,
        },
        options.spaceId,
        options.snapshotsImportPath,
        destination,
        this.#lowerer,
      ),
      appliedStatements: appliedStatementsInOrder(
        options.statements,
        statements.value.plannedStatements,
        (statement) => storedRewrites.value.operationIndexes(calls, statement),
      ),
      ...subjectsOfCalls(
        sqliteCallSubjects(
          calls,
          new Map(fieldEventCalls.map((fieldEvent) => [fieldEvent.call, fieldEvent])),
          storedRewrites.value.storedValues,
          storedRewrites.value.storedKeys,
          storedRewrites.value.rowDeletions,
          (table) => tablesReferencing(options.contract, table),
        ),
        {
          fromContract: options.fromContract,
          contract: options.contract,
          origins: statements.value.origins,
          storageRenames: statements.value.storageRenames,
          byHand: sqliteTableRenameByHand,
          removedVariants: storedRewrites.value.removedVariants,
        },
      ),
    };
  }

  /**
   * Plans the statements against a working copy of the schema the plan starts from, in order, so
   * each rename's index replacements are computed against the schema the earlier statements left.
   * The diff then runs on that schema.
   */
  private planStatements(
    options: SqlMigrationPlannerPlanOptions,
  ): Result<
    PlannedStatements<WorkingSchemaCall> & { readonly schema: SqlSchemaIR },
    SqlPlannerConflict
  > {
    const working = createWorkingSchema(sqliteActualSchema(options.schema));
    const planned = planStatements<WorkingSchemaCall>({
      statements: options.statements.filter(isRenameStatement),
      fromContract: options.fromContract,
      contract: options.contract,
      policy: options.policy,
      target: {
        tables: () => sqliteSchemaTables(working.current),
        renameTableCall: (rename) =>
          sqliteTableRenameCall({
            previous: working.current,
            contract: options.contract,
            rename,
            frameworkComponents: options.frameworkComponents,
          }),
        renameColumnCall: (rename) =>
          sqliteColumnRenameCall({
            previous: working.current,
            contract: options.contract,
            rename,
            frameworkComponents: options.frameworkComponents,
          }),
        dropColumnCalls: ({ table, column }) =>
          sqliteDropColumnCalls(working.current, table, column),
        columnDependents: ({ table, column }) => {
          const current = working.current.tables[table];
          return {
            objects:
              current === undefined
                ? []
                : sqliteColumnDependents(current, column, columnIsReferenced(current, column)),
            // A plan with no origin reads the database, whose sqlite_master holds every view and trigger.
            complete: options.origin === null,
          };
        },
        foreignKeyChecksByHand: SQLITE_FOREIGN_KEY_CHECKS_BY_HAND,
        apply: (call) => working.apply(call),
      },
    });
    if (!planned.ok) return planned;
    return ok({ ...planned.value, schema: working.current });
  }

  private ensureAdditivePolicy(policy: MigrationOperationPolicy): SqlPlannerFailureResult | null {
    if (!policy.allowedOperationClasses.includes('additive')) {
      return plannerFailure([
        {
          kind: 'unsupportedOperation',
          summary: 'Migration planner requires additive operations be allowed',
          why: 'The planner requires the "additive" operation class to be allowed in the policy.',
        },
      ]);
    }
    return null;
  }

  /**
   * Diffs the target contract against the live schema via the one differ
   * (the same tree-building `diffSqliteSchema` uses, plus the
   * op-render stamper) and prepares the issue list `planIssues` consumes.
   *
   * Three passes, in order:
   * 1. Subtree coalescing — the differ is total (a missing/extra table also
   *    emits an issue for every column/constraint under it); those nested
   *    issues are redundant once the table-level `CreateTable`/`DropTable`
   *    call already accounts for the whole subtree. Runs FIRST, over the
   *    complete diff: a sibling-owned extra table's column issues must
   *    collapse into its one table-level issue before the ownership pass,
   *    because a bare column node carries no table reference — if coalescing
   *    ran after ownership dropped the table-level issue, the orphaned column
   *    issues would survive and the planner would emit drops against a
   *    sibling space's table.
   * 2. Ownership — a live extra is only this plan's to drop when no contract
   *    space owns it. The differ ran against THIS space's contract, so a
   *    table a sibling owns surfaces here as `not-expected`; the planner asks
   *    the ownership oracle (the passive aggregate) whether any space declares
   *    it and, if so, leaves it alone. A table no space owns stays a genuine
   *    extra. Ownership lives in the aggregate; the planner only asks. No
   *    oracle (single-space) keeps every extra.
   * 3. Strict-mode extras gating — `not-expected` (extra table/column/
   *    constraint) issues are dropped entirely outside strict mode, mirroring
   *    the retired coordinate walk's `if (strict) { ...extra_* } }` guards:
   *    an additive-only plan must never even consider dropping an unclaimed
   *    object, not just refuse to emit the drop.
   */
  private collectSchemaIssues(
    options: SqlMigrationPlannerPlanOptions,
    schema: SqlSchemaIR,
  ): {
    readonly expected: SqlSchemaIR;
    readonly actual: SqlSchemaIR;
    readonly issues: readonly SchemaDiffIssue[];
  } {
    const allowed = options.policy.allowedOperationClasses;
    const strict = allowed.includes('widening') || allowed.includes('destructive');
    const {
      expected,
      actual,
      issues: rawIssues,
    } = buildSqlitePlanDiff({
      contract: options.contract,
      actualSchema: schema,
      frameworkComponents: options.frameworkComponents,
    });
    const coalesced = coalesceSubtreeIssues(rawIssues);
    const owned = retainUnownedExtras(coalesced, options.ownership);
    const issues = strict ? owned : owned.filter((issue) => issueOutcome(issue) !== 'not-expected');
    return { expected, actual, issues };
  }
}

/**
 * Drops a `not-expected` issue when it is a whole extra TABLE that some
 * contract space owns, asking the ownership oracle per node.
 *
 * The consultation applies ONLY to table-level extras — a live table this
 * space's contract lacks — identified by asking the issue's own node
 * (`nodeKind === table`), never by counting path segments. SQLite is a
 * single-namespace target, so every coordinate is qualified with the shared
 * `UNBOUND_NAMESPACE_ID` sentinel (the same one the aggregate's declared
 * entities carry for this target). `entityKind` is the literal `'table'`:
 * this function only ever asks about a node already confirmed to be
 * `RelationalSchemaNodeKind.table` (checked just above), and that's a
 * diff-tree `nodeKind` spelling (`'sql-table'`) distinct from the storage
 * `entries` vocabulary `elementCoordinates` walks (`'table'`) — the literal
 * is that storage-entries spelling. `declaresEntity` answers over the whole
 * composition (self included), so a positive answer on such a table means
 * another space owns it (a table this space owned would be in its expected
 * tree, never an extra): leave it. A negative answer means no space owns
 * it — a genuine orphan to drop.
 *
 * A DEEPER extra (an extra column/constraint on a table this space DOES own —
 * only the child drifted, so the table is in the expected tree) is this
 * space's own drift and is always kept for dropping; asking the oracle there
 * would wrongly suppress it, because the owned table answers `true`. No oracle
 * ⇒ every extra is kept (single-space plan).
 */
function retainUnownedExtras(
  issues: readonly SchemaDiffIssue[],
  ownership: SchemaOwnership | undefined,
): readonly SchemaDiffIssue[] {
  if (ownership === undefined) return issues;
  return issues.filter((issue) => {
    if (issueOutcome(issue) !== 'not-expected') return true;
    const node = issueNode(issue);
    if (node === undefined || node.nodeKind !== RelationalSchemaNodeKind.table) return true;
    const tableName = issue.path[1];
    return (
      tableName === undefined ||
      !ownership.declaresEntity({
        namespaceId: UNBOUND_NAMESPACE_ID,
        entityKind: 'table',
        entityName: tableName,
      })
    );
  });
}

/**
 * The calls that drop `column` of `table` in the working schema: in place when no constraint or
 * index whose columns introspection reads names it, otherwise a rebuild of the table without it and
 * without what names it, since SQLite cannot drop such a column in place. Introspection cannot read
 * the predicate of a partial index or the expression of an expression index, which no SQLite
 * contract declares, so either way each such index is dropped in its own call first and the plan
 * lists it. Either then checks the database for a trigger it would break or lose, which a plan made
 * from the contracts cannot see. The rebuild creates again the indexes it keeps, unique ones as
 * unique.
 */
function sqliteDropColumnCalls(
  schema: SqlSchemaIR,
  tableName: string,
  column: string,
): readonly (DropIndexCall | DropColumnCall | RecreateTableCall)[] {
  const table = schema.tables[tableName];
  if (table === undefined) {
    return [new DropColumnCall(tableName, column, { checkTriggers: true })];
  }
  const rebuilt = tableWithoutColumn(table, column);
  const recreatable = (index: SqlIndexIR) => !index.partial && !hasExpressionColumn(index);
  const unreadableIndexDrops = rebuilt.indexes
    .filter((index) => !recreatable(index))
    .map((index) => new DropIndexCall(tableName, index.name));
  if (!columnIsReferenced(table, column)) {
    return [
      ...unreadableIndexDrops,
      new DropColumnCall(tableName, column, { checkTriggers: true }),
    ];
  }
  return [
    ...unreadableIndexDrops,
    new RecreateTableCall({
      tableName,
      contractTable: tableSpecFromNode(rebuilt),
      schemaColumnNames: Object.keys(table.columns),
      indexes: rebuilt.indexes
        .filter(recreatable)
        .map((index) => sqliteIndexSpec(index.name, index.columns ?? [], index.unique)),
      summary: `Recreates table ${tableName} without column ${column}`,
      label: `Recreate table ${tableName} without column ${column}`,
      postchecks: [],
      operationClass: 'destructive',
      checkTriggers: { droppedColumn: column },
    }),
  ];
}

/** Whether introspection read an expression column of `index`, which SQLite reports with no name. */
function hasExpressionColumn(index: SqlIndexIR): boolean {
  const columns: readonly (string | null)[] = index.columns ?? [];
  return columns.includes(null);
}

/** The tables of `contract` with a foreign key to `table`. */
function tablesReferencing(
  contract: SqlMigrationPlannerPlanOptions['contract'],
  table: string,
): readonly string[] {
  const tables = contract.storage.namespaces[UNBOUND_NAMESPACE_ID]?.entries.table ?? {};
  return Object.entries(tables).flatMap(([name, candidate]) =>
    candidate.foreignKeys.some(({ target }) => target.tableName === table) ? [name] : [],
  );
}
