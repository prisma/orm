import {
  type Contract,
  governingControlPolicy,
  UNBOUND_NAMESPACE_ID,
} from '@internal/contract/types';
import {
  appliedStatementsInOrder,
  backfillOfDefaultedField,
  detectTableNameCaseChanges,
  extractCodecControlHooks,
  fieldStatementColumns,
  type NamespaceRename,
  otherSpaceDeclaring,
  type PlannedStatements,
  partitionCallsByControlPolicy,
  partitionIssuesByControlPolicy,
  planFieldEventCalls,
  plannedStatementsAfter,
  plannerFailure,
  planStatements,
  planStoredRewrites,
  planVariantColumnClears,
  planVariantStorageMoves,
  reservedNameConflicts,
  type SqlMigrationPlannerPlanOptions,
  type SqlPlannerConflict,
  type SqlPlannerFailureResult,
  type SuppressionRecord,
  sqlTypeLookupsOf,
  subjectsOfCalls,
  type TargetRefusal,
  variantStorageMoveNotice,
} from '@internal/family-sql/control';
import type { ExecuteRequestLowerer } from '@internal/family-sql/control-adapter';
import type { TargetBoundComponentDescriptor } from '@internal/framework-components/components';
import type {
  AppliedMigrationStatement,
  MigrationAccessChange,
  MigrationDataLoss,
  MigrationOperationClass,
  MigrationPlanNamespaces,
  MigrationPlanner,
  MigrationPlanWithAuthoringSurface,
  MigrationScaffoldContext,
  MigrationTemporaryValue,
  PlanOrigin,
  ResolvedMigrationStatement,
  SchemaDiffIssue,
  SchemaOwnership,
} from '@internal/framework-components/control';
import {
  isRenameStatement,
  issueOutcome,
  type MigrationOperationPolicy,
} from '@internal/framework-components/control';
import type { SqlStorage } from '@internal/sql-contract/types';
import { namingOf, parseWireName } from '@internal/sql-schema-ir/naming';
import type { SqlSchemaIR } from '@internal/sql-schema-ir/types';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import { ok, type Result } from '@internal/utils/result';
import { DEFAULT_NAMESPACE_ID } from '../namespace-ids';
import { ownEntry } from '../own-entry';
import { PostgresRlsPolicy } from '../postgres-rls-policy';
import { postgresNodeStorageCoordinate } from '../schema-ir/node-storage-coordinate';
import { PostgresDatabaseSchemaNode } from '../schema-ir/postgres-database-schema-node';
import { PostgresExtensionSchemaNode } from '../schema-ir/postgres-extension-schema-node';
import { PostgresNativeEnumSchemaNode } from '../schema-ir/postgres-native-enum-schema-node';
import { PostgresPolicySchemaNode } from '../schema-ir/postgres-policy-schema-node';
import { PostgresTableSchemaNode } from '../schema-ir/postgres-table-schema-node';
import { PostgresSchemaNodeKind, type SqlSchemaDiffNode } from '../schema-ir/schema-node-kinds';
import { plannedConstraintNameRenames } from './constraint-name-renames';
import {
  renderPostgresSuppression,
  resolveNamespaceIdForDdlSchema,
  resolvePostgresCallControlPolicySubject,
  resolvePostgresNodeIssueControlPolicySubject,
  resolvePostgresNodeIssueCreationFactoryName,
} from './control-policy';
import { declaredViewAt, declaresManagedTableAt, declaresViewIn } from './declared-view';
import { buildPostgresPlanDiff } from './diff-database-schema';
import { droppedRelationNames } from './dropped-relation-names';
import { pairCheckRenames, pairIndexRenames } from './index-and-check-renames';
import {
  coalesceSubtreeIssues,
  conflictForDisallowedCall,
  issueNode,
  issueSchemaName,
  planIssues,
} from './issue-planner';
import type { PostgresOpFactoryCall, RemoveStoredValueCall } from './op-factory-call';
import {
  AlterColumnTypeCall,
  CreatePostgresRlsPolicyCall,
  CreateSchemaCall,
  DropColumnCall,
  DropNativeEnumTypeCall,
  DropPostgresRlsPolicyCall,
  DropSchemaCall,
  DropTableCall,
  RawSqlCall,
  type RenameColumnCall,
  RenameConstraintCall,
  RenameIndexCall,
  RenamePostgresRlsPolicyCall,
  RenameSchemaCall,
  type RenameTableCall,
  SetTableSchemaCall,
} from './op-factory-call';
import { postgresCallSubjects } from './operation-subjects';
import { TypeScriptRenderablePostgresMigration } from './planner-produced-postgres-migration';
import {
  type CallMigrationStrategy,
  postgresPlannerStrategies,
  tableAt,
} from './planner-strategies';
import { policyBlockedTableDrops } from './policy-blocked-table-drops';
import { postgresContractToSchema } from './postgres-contract-to-schema';
import { POSTGRES_RESERVED_SCHEMAS } from './reserved-schemas';
import {
  emissionSchemaForNamespace,
  resolveDdlSchemaForNamespaceStorage,
} from './resolve-ddl-schema';
import { postgresSchemaTables } from './schema-tables';
import {
  postgresStoredKeyCalls,
  postgresStoredKeyFillCalls,
  postgresStoredValueCallClasses,
  postgresStoredValueCalls,
  postgresVariantColumnClears,
  postgresVariantMoveChecks,
  postgresVariantRowCalls,
  storedValueCallsStrategy,
} from './stored-value-calls';
import {
  postgresColumnRenameCall,
  postgresTableRenameByHand,
  postgresTableRenameCall,
  renameTableByHandStatements,
  renderRenameTableCall,
} from './table-rename-calls';
import { withChecksAroundTypeChanges } from './type-change-checks';
import { verifyPostgresNamespacePresence } from './verify-postgres-namespaces';
import { withViewTypeAdvice } from './view-column-type-advice';
import { planPostgresViews } from './view-planning';
import { createWorkingSchema } from './working-schema';

type PlannerFrameworkComponents = SqlMigrationPlannerPlanOptions extends {
  readonly frameworkComponents: infer T;
}
  ? T
  : ReadonlyArray<unknown>;

type PlannerOptionsWithComponents = SqlMigrationPlannerPlanOptions & {
  readonly frameworkComponents: PlannerFrameworkComponents;
};

function partitionPostgresCallsByControlPolicy<TCall extends PostgresOpFactoryCall>(
  calls: readonly TCall[],
  contract: Contract<SqlStorage>,
) {
  return partitionCallsByControlPolicy({
    calls,
    contract,
    resolveControlPolicySubject: (call) => resolvePostgresCallControlPolicySubject(call, contract),
    resolveFactoryName: (call) => call.factoryName,
  });
}

export function createPostgresMigrationPlanner(
  lowerer: ExecuteRequestLowerer,
): PostgresMigrationPlanner {
  return new PostgresMigrationPlanner(lowerer);
}

/**
 * Result of `PostgresMigrationPlanner.plan()`. A discriminated union whose
 * success variant carries a `TypeScriptRenderablePostgresMigration` — a
 * migration object that both the CLI (via `renderTypeScript()`) and the
 * SQL-typed callers (via `operations`, `describe()`, etc.) consume
 * uniformly.
 */
export type PostgresPlanResult =
  | {
      readonly kind: 'success';
      readonly plan: TypeScriptRenderablePostgresMigration;
      readonly warnings?: readonly SqlPlannerConflict[];
      readonly appliedStatements: readonly AppliedMigrationStatement[];
      readonly dataLoss: readonly MigrationDataLoss[];
      readonly accessChanges: readonly MigrationAccessChange[];
      readonly temporaryValues: readonly MigrationTemporaryValue[];
      readonly namespaces: MigrationPlanNamespaces;
    }
  | SqlPlannerFailureResult;

/**
 * Postgres migration planner — a thin wrapper over `planIssues`.
 *
 * `plan()` diffs the target contract against the live schema via the one
 * differ (`buildPostgresPlanDiff`, producing node-typed `SchemaDiffIssue[]`)
 * and delegates to `planIssues` with the unified `postgresPlannerStrategies`
 * list: NOT-NULL backfill, type-change, nullable-tightening, codec-hook
 * storage types, component-declared dependency installs, and
 * shared-temp-default / empty-table-guarded NOT-NULL add-column. The same
 * strategy list runs for `migration plan`, `db update`, and `db init`;
 * behavior diverges purely on `policy.allowedOperationClasses` (the
 * data-safe strategies short-circuit when `'data'` is excluded). The issue
 * planner applies operation-class policy gates and emits a single
 * `PostgresOpFactoryCall[]` that drives both the runtime-ops view (via
 * `renderOps`) and the `renderTypeScript()` authoring surface. RLS policy
 * drift (the structural half of the same one-differ tree) is handled
 * separately via `planPostgresSchemaDiff`.
 */
export class PostgresMigrationPlanner implements MigrationPlanner<'sql', 'postgres'> {
  readonly #lowerer: ExecuteRequestLowerer | undefined;

  constructor(lowerer?: ExecuteRequestLowerer) {
    this.#lowerer = lowerer;
  }

  plan(options: {
    readonly contract: unknown;
    readonly schema: unknown;
    readonly policy: MigrationOperationPolicy;
    /**
     * The "from" contract (state the planner assumes the database starts
     * at), or `null` when there is none. `migration plan` passes the
     * contract of the migration it plans from; `db update` passes the
     * contract the database's signature names when its snapshot can be read,
     * and `null` otherwise; `db init` passes `null`. When present alongside the
     * `'data'` operation class, strategies that need from/to column-shape
     * comparisons (unsafe type change, nullability tightening) activate.
     *
     * Typed as the framework `Contract | null` to satisfy the
     * `MigrationPlanner` interface contract; `planSql` narrows to the SQL
     * shape via `SqlMigrationPlannerPlanOptions`.
     */
    readonly fromContract: Contract | null;
    /** The origin the produced plan asserts: its `describe().from` and `origin`. */
    readonly origin: PlanOrigin | null;
    readonly statements: readonly ResolvedMigrationStatement[];
    readonly schemaName?: string;
    readonly frameworkComponents: ReadonlyArray<TargetBoundComponentDescriptor<'sql', string>>;
    /**
     * Contract space this plan applies to. Stamped onto the produced
     * {@link TypeScriptRenderablePostgresMigration.spaceId} so the runner keys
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
  }): PostgresPlanResult {
    return this.planSql(
      blindCast<
        SqlMigrationPlannerPlanOptions,
        'framework planner options are the SQL-specific planner options for the Postgres planner implementation'
      >(options),
    );
  }

  emptyMigration(
    context: MigrationScaffoldContext,
    spaceId: string,
  ): MigrationPlanWithAuthoringSurface {
    return new TypeScriptRenderablePostgresMigration(
      [],
      {
        from: context.fromHash,
        to: context.toHash,
      },
      spaceId,
      context.snapshotsImportPath,
      this.#lowerer,
    );
  }

  private planSql(options: SqlMigrationPlannerPlanOptions): PostgresPlanResult {
    const schemaName =
      options.schemaName ??
      Object.keys(options.contract.storage.namespaces).find((id) => id !== UNBOUND_NAMESPACE_ID) ??
      UNBOUND_NAMESPACE_ID;
    const policyResult = this.ensureAdditivePolicy(options.policy);
    if (policyResult) {
      return policyResult;
    }
    const reservedSchemas = reservedNameConflicts(
      options.spaceId,
      options.contract.storage,
      options.fromContract,
      POSTGRES_RESERVED_SCHEMAS,
    );
    if (reservedSchemas.length > 0) return plannerFailure(reservedSchemas);

    // The one combined tree diff drives the whole plan: relational findings
    // become structural DDL via `planIssues`, policy findings become RLS ops
    // via `planPostgresSchemaDiff`. Verify runs its own full-tree node diff
    // (`diffSchema`) over the same schema and rejects on a
    // surviving failure.
    PostgresDatabaseSchemaNode.assert(options.schema);
    const statements = this.planStatements(options, options.schema);
    if (!statements.ok) {
      return plannerFailure([statements.failure]);
    }
    const { schema } = statements.value;
    const removedSchemas = removedNamespaceSchemas(options, schema);
    const droppableSchemas = removedSchemas.filter((name) => !keptSchema(options, name));
    // Without a view in the schema, the origin's old name stays, so that the plan is what it was: a renamed schema that loses its last table keeps that table (TML-4565). The condition goes when that is fixed.
    const originSchemas = originSchemaNames(options.fromContract).map((name) => {
      const renamed = schemaNameAfterRenames(name, options.statements);
      return declaresViewIn(options.contract, renamed) ? renamed : name;
    });
    const {
      issues: rawIssues,
      viewIssues,
      expected: expectedSchema,
      ownedSchemas,
    } = buildPostgresPlanDiff({
      contract: options.contract,
      actualSchema: schema,
      frameworkComponents: options.frameworkComponents,
      originSchemas,
      originExtensions: originExtensionNames(options.fromContract),
    });
    const policyDiffIssues = rawIssues.filter(isPolicyDiffIssue);
    // Role diff issues resolve to the `external` control policy (see
    // `resolvePostgresNodeIssueControlPolicySubject`'s role branch), so the
    // control-policy partition below suppresses them to zero ops on its own,
    // before `mapNodeIssueToCall` ever sees them — no separate exclusion
    // needed here.
    const keptTables = unmanagedTablesUnderViewNames(rawIssues, options);
    const relationalDiffIssues = rawIssues.filter(
      (issue) => !isPolicyDiffIssue(issue) && !keptTables.keeps(issue),
    );

    // The generic differ is total and un-gated: strict-mode extras filtering
    // (dropping `not-expected` findings outside strict mode, mirroring the
    // retired coordinate walk's `if (strict) { ...extra_* } }` guards),
    // subtree coalescing (a missing/extra table also emits an issue for
    // every child under it — redundant once the table-level Create/Drop call
    // already accounts for the whole subtree), and ownership are all post-diff
    // planner steps.
    //
    // Ownership: a live extra is only this plan's to drop when no contract
    // space owns it. The differ ran against THIS space's contract, so a table
    // a sibling space owns surfaces here as `not-expected`; the planner asks
    // the ownership oracle (the passive aggregate) whether any space declares
    // it and, if so, leaves it alone — it is a sibling's table, not an orphan.
    // A table no space owns stays a genuine extra to drop under a destructive
    // policy. Ownership lives in the aggregate; the planner only asks. Absent
    // oracle (single-space, none handed) keeps every extra. Coalescing MUST
    // run before this so a sibling-owned table's child issues have already
    // collapsed into the one table-level issue that carries the table name.
    const strict =
      options.policy.allowedOperationClasses.includes('widening') ||
      options.policy.allowedOperationClasses.includes('destructive');
    const coalesced = coalesceSubtreeIssues(
      relationalDiffIssues.filter((issue) => !isOriginNamespaceIssue(issue, originSchemas)),
    );
    const owned = retainUnownedExtras(coalesced, options.ownership, (ddlSchemaName) =>
      namespaceIdOfSchema(options, ddlSchemaName),
    );
    const gated = strict ? owned : owned.filter((issue) => issueOutcome(issue) !== 'not-expected');

    // Namespace presence (`CREATE SCHEMA`) is a planner-only op-generation
    // concern stitched in here rather than inside the shared diff — verify
    // never needs it (a missing schema already surfaces as a `not-found`
    // table in the relational findings). These synthesized issues are added
    // AFTER coalescing/scoping (never coalesced against the table diff —
    // their path is an ancestor of every table path under that schema, so
    // running them through the same coalesce would swallow the table-level
    // `not-found` issues that drive `CREATE TABLE`) and are NOT subject to
    // sibling-space scoping, matching the retired coordinate walk exactly.
    const namespaceIssues = verifyPostgresNamespacePresence({
      contract: options.contract,
      schema,
    });
    const schemaIssues = [...namespaceIssues, ...gated];

    // Index rename post-pass (the policy pass's structure, generalized): a
    // `not-found` and a `not-expected` index that are one rename collapse
    // into a single widening `ALTER INDEX … RENAME TO` before the per-issue
    // mapping turns them into create + drop. Consumed issues never reach
    // `planIssues`; the rename calls go through the same call-side
    // control-policy partition the policy ops use.
    const indexRenames = pairIndexRenames(options, schemaIssues);
    const checkRenames = pairCheckRenames(options, schemaIssues);
    const renameConsumed = new Set([...indexRenames.consumed, ...checkRenames.consumed]);
    const plannableIssues =
      renameConsumed.size === 0
        ? schemaIssues
        : schemaIssues.filter((issue) => !renameConsumed.has(issue));

    const codecHooks = extractCodecControlHooks(options.frameworkComponents);
    const types = sqlTypeLookupsOf(options.frameworkComponents);
    const storedRewrites = planStoredRewrites<PostgresOpFactoryCall, RemoveStoredValueCall>({
      statements: options.statements,
      fromContract: options.fromContract,
      contract: options.contract,
      tables: postgresSchemaTables(schema, options.contract),
      types,
      policy: options.policy,
      calls: {
        storedKeyCalls: (rewrites) => postgresStoredKeyCalls(rewrites, options.contract),
        storedKeyFillCalls: (fills) => postgresStoredKeyFillCalls(fills, options.contract),
        storedValueCalls: (rewrites) =>
          postgresStoredValueCalls(rewrites, options.contract, types.codecLookup),
        variantRowCalls: (rewrites) =>
          postgresVariantRowCalls(rewrites, options.contract, types.codecLookup),
        storedValueClasses: postgresStoredValueCallClasses,
      },
    });
    if (!storedRewrites.ok) {
      return plannerFailure([storedRewrites.failure]);
    }
    const variantMoves = planVariantStorageMoves(options);
    const variantChecks = postgresVariantMoveChecks(variantMoves, options.fromContract);
    const variantClears = postgresVariantColumnClears(
      planVariantColumnClears(options),
      options.fromContract,
    );
    // Strategies get two views of the start state. `schema` is one namespace node, for probes by bare table name in the planned namespace (shared-temp-default safety, FK/unique probes); a flat merge of every namespace would collide same-named tables. `startTree` and `endTree` are the whole trees, for decisions that cross tables and namespaces, such as the foreign keys that depend on a primary key.
    const relationalSchema = relationalNamespaceNode(schema, schemaName);

    // Input-side control-policy partition. `external` / `observed` subjects
    // — and non-creation issues for `tolerated` subjects — are dropped from
    // the planner's input entirely; the planner never observes them, never
    // diffs them, never generates DDL for them. Suppression warnings are
    // built directly from the suppressed partition (one per subject), so the
    // user-visible message survives even when the planner would have failed
    // to model the subject's live shape.
    const issuePartition = partitionIssuesByControlPolicy({
      issues: plannableIssues,
      contract: options.contract,
      resolveControlPolicySubject: (issue) =>
        resolvePostgresNodeIssueControlPolicySubject(issue, options.contract),
      resolveCreationFactoryName: resolvePostgresNodeIssueCreationFactoryName,
    });

    // The case guard runs on the plannable partition only: a table the
    // control policy keeps the planner away from (`external`, `observed`) is
    // never dropped or created, so it cannot form a drop-and-create pair.
    const caseChangeConflicts = detectTableNameCaseChanges({
      issues: issuePartition.plannable,
      tableOf: (issue) => {
        const node = issueNode(issue);
        return node !== undefined && PostgresTableSchemaNode.is(node) ? node : undefined;
      },
      namespaceIdOf: (issue) =>
        resolveNamespaceIdForDdlSchema(options.contract, issueSchemaName(issue) ?? schemaName),
      renameByHandStatements: (rename) => renameTableByHandStatements(options.contract, rename),
      renameTableCall: renderRenameTableCall,
      contract: options.contract,
      defaultNamespaceId: DEFAULT_NAMESPACE_ID,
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

    const result = planIssues({
      issues: issuePartition.plannable,
      toContract: options.contract,
      // `fromContract` is `null` for `db init`, and for `db update` when the
      // database's signature names no readable contract. Then data-safety
      // strategies needing from/to comparisons (unsafe type change, nullable
      // tightening) are inapplicable, and reconciliation falls through to
      // `mapNodeIssueToCall`'s direct destructive handlers.
      fromContract: options.fromContract,
      schemaName,
      codecHooks,
      types,
      ...ifDefined('schema', relationalSchema),
      startTree: schema,
      endTree: expectedSchema,
      ownedSchemas,
      foreignKeyDropAuthority: (ddlSchemaName, tableName, foreignKey) => {
        if (keptTables.has(ddlSchemaName, tableName)) return 'underViewName';
        const namespaceId = resolveNamespaceIdForDdlSchema(options.contract, ddlSchemaName);
        const ownedElsewhere =
          tableAt(options.contract.storage, namespaceId, tableName) === undefined &&
          options.ownership?.declaresEntity({
            namespaceId,
            entityKind: 'table',
            entityName: tableName,
          });
        if (ownedElsewhere === true) return 'otherSpace';
        const dropIssue: SchemaDiffIssue<SqlSchemaDiffNode> = {
          path: ['database', ddlSchemaName, tableName, foreignKey.id],
          actual: foreignKey,
        };
        const { plannable } = partitionIssuesByControlPolicy({
          issues: [dropIssue],
          contract: options.contract,
          resolveControlPolicySubject: (issue) =>
            resolvePostgresNodeIssueControlPolicySubject(issue, options.contract),
          resolveCreationFactoryName: resolvePostgresNodeIssueCreationFactoryName,
        });
        return plannable.length === 1 ? 'allowed' : 'controlPolicy';
      },
      policy: options.policy,
      frameworkComponents: options.frameworkComponents,
      statementColumns: fieldStatementColumns(options.statements, options.contract),
      strategies: [
        ...postgresPlannerStrategies,
        dropRemovedSchemasStrategy(
          droppableSchemas.filter((schemaName) => !holdsView(schema, schemaName)),
        ),
        storedValueCallsStrategy(storedRewrites.value.calls),
      ],
    });

    // Relational conflicts and policy-drift conflicts compose into ONE
    // failure so the user sees the complete set in a single round.
    const schemaDiff = this.planPostgresSchemaDiff(options, policyDiffIssues);
    if (!result.ok || schemaDiff.conflicts.length > 0) {
      return plannerFailure([...(result.ok ? [] : result.failure), ...schemaDiff.conflicts]);
    }

    const renamePartition = partitionPostgresCallsByControlPolicy(
      [
        ...indexRenames.calls,
        ...checkRenames.calls,
        ...plannedConstraintNameRenames({ ...options, schema }, result.value.calls),
      ],
      options.contract,
    );

    const schemaDiffPartition = partitionPostgresCallsByControlPolicy(
      schemaDiff.calls,
      options.contract,
    );

    // Inline `onFieldEvent`-emitted ops after structural DDL. The fixed
    // ordering is `structural → added → dropped → altered`, with
    // within-group sorting by `(tableName, fieldName)` so re-emits are
    // byte-stable. The hook fires only at the application emitter —
    // extension-space planning never reaches this helper.
    const fieldEventCalls = planFieldEventCalls({
      priorContract: options.origin === null ? null : options.fromContract,
      newContract: options.contract,
      codecHooks,
      tableRenames: statements.value.tableRenames,
      columnRenames: statements.value.columnRenames,
      dataTypes: types.dataTypeLookup,
    });
    const fieldEventOps = fieldEventCalls.map(({ call }) => call);
    // Codec hook ops are target-agnostic `OpFactoryCall`; Postgres planning
    // lifts them at this integration boundary (see field-event-planner JSDoc).
    const fieldEventPostgresCalls = blindCast<
      readonly PostgresOpFactoryCall[],
      'Codec hook ops conform to PostgresOpFactoryCall at the app emitter boundary'
    >(fieldEventOps);
    const fieldEventPartition = partitionPostgresCallsByControlPolicy(
      fieldEventPostgresCalls,
      options.contract,
    );
    const ddlSchemaOf = (name: string) =>
      name === UNBOUND_NAMESPACE_ID
        ? resolveDdlSchemaForNamespaceStorage(options.contract.storage, UNBOUND_NAMESPACE_ID)
        : name;
    const ordered = movePolicyDropsBeforeBlockedDdl(
      withChecksAroundTypeChanges({
        calls: result.value.calls,
        expected: expectedSchema,
        actual: schema,
        ddlSchemaOf,
      }),
      schemaDiffPartition.kept,
    );
    const droppedByStructural = droppedRelationNames(ordered.structural, schema, ddlSchemaOf);
    const beforeStructural = (call: PostgresOpFactoryCall) => {
      if (!(call instanceof RenameConstraintCall || call instanceof RenameIndexCall)) return false;
      const renamedTo =
        call instanceof RenameConstraintCall ? call.newConstraintName : call.newIndexName;
      return (
        !droppedByStructural(call.schemaName, renamedTo) &&
        statements.value.alreadyRenamedTables.some(
          (table) =>
            call.schemaName === emissionSchemaForNamespace(options.contract, table.namespaceId) &&
            call.tableName === table.table,
        )
      );
    };
    const calls = [
      ...variantChecks,
      ...statements.value.calls,
      ...renamePartition.kept.filter(beforeStructural),
      ...ordered.structural,
      ...variantClears.calls,
      ...renamePartition.kept.filter((call) => !beforeStructural(call)),
      ...ordered.policyCalls,
      ...fieldEventPartition.kept,
    ];
    const blockedTableDrops = policyBlockedTableDrops({
      calls,
      schema,
      expected: expectedSchema,
      ddlSchemaOf,
    });
    if (blockedTableDrops.length > 0) {
      return plannerFailure(blockedTableDrops);
    }
    const views = planPostgresViews({
      contract: options.contract,
      fromContract: options.fromContract,
      schema,
      expected: expectedSchema,
      originTree: () => postgresContractToSchema(options.fromContract, options.frameworkComponents),
      viewIssues: withViewTypeAdvice(viewIssues, options.frameworkComponents),
      schemasKeptForViews: droppableSchemas.filter((name) => holdsView(schema, name)),
      calls,
      originSchemaName: (name) => schemaNameBeforeRenames(name, options.statements),
    });
    const allowed = options.policy.allowedOperationClasses;
    const refusedSteps = [...views.drops, ...views.steps].filter(
      (step) => !allowed.includes(step.operationClass),
    );
    if (views.conflicts.length > 0 || refusedSteps.length > 0) {
      return plannerFailure([
        ...views.conflicts,
        ...refusedSteps.map((step) => conflictForDisallowedCall(step, allowed)),
      ]);
    }
    // Byte-identical suppression warnings (the same subject suppressed by
    // more than one partition) collapse to one; distinct subjects — e.g. a
    // table-level suppression beside a policy-level one naming its
    // rlsPolicy — stay separate.
    const seenWarnings = new Set<string>();
    const warnings: SqlPlannerConflict[] = [
      ...issuePartition.suppressions,
      ...renamePartition.suppressions,
      ...schemaDiff.suppressions,
      ...schemaDiffPartition.suppressions,
      ...fieldEventPartition.suppressions,
    ]
      .map((record) => renderPostgresSuppression(record, options.contract))
      .filter((warning) => {
        const key = JSON.stringify(warning);
        if (seenWarnings.has(key)) return false;
        seenWarnings.add(key);
        return true;
      })
      .concat(
        variantMoves.map(variantStorageMoveNotice),
        views.removedWarnings,
        views.differenceWarnings,
      );

    return Object.freeze({
      kind: 'success' as const,
      plan: new TypeScriptRenderablePostgresMigration(
        [...views.drops, ...calls, ...views.steps],
        {
          from: options.origin?.storageHash ?? null,
          to: options.contract.storage.storageHash,
        },
        options.spaceId,
        options.snapshotsImportPath,
        this.#lowerer,
      ),
      ...shiftedOperations(views.drops.length, {
        appliedStatements: appliedStatementsInOrder(
          options.statements,
          plannedStatementsAfter(statements.value.plannedStatements, variantChecks.length),
          (statement) => storedRewrites.value.operationIndexes(calls, statement),
        ),
        ...subjectsOfCalls(
          postgresCallSubjects(calls, {
            contract: options.fromContract ?? options.contract,
            fieldEvents: new Map(
              fieldEventCalls.map((fieldEvent) => [fieldEvent.call, fieldEvent]),
            ),
            storedValues: storedRewrites.value.storedValues,
            storedKeys: storedRewrites.value.storedKeys,
            variantRows: storedRewrites.value.variantRows,
            clearedFields: variantClears.clearedFields,
          }),
          {
            fromContract: options.fromContract,
            contract: options.contract,
            origins: statements.value.origins,
            storageRenames: statements.value.storageRenames,
            byHand: postgresTableRenameByHand(options.contract),
            removedVariants: storedRewrites.value.removedVariants,
            movedVariants: variantMoves.map(({ model }) => model),
          },
        ),
      }),
      namespaces: {
        removed: removedSchemas.map((schemaName) => namespaceIdOfSchema(options, schemaName)),
        added: addedNamespaceIds(options),
      },
      ...(warnings.length > 0 ? { warnings: Object.freeze(warnings) } : {}),
    });
  }

  /**
   * Maps the RLS policy findings of the one combined tree diff
   * (`buildPostgresPlanDiff`, already ownership-filtered) into
   * `CREATE POLICY` / `DROP POLICY` / `ALTER POLICY … RENAME TO` ops — a
   * `not-equal` finding (an exact-named policy whose content drifted)
   * becomes drop + create, or a disallowed-call conflict when the policy
   * forbids the drop, which is `widening`. It
   * does not re-diff — it consumes exactly the policy-node subset of the
   * shared diff's issues. Enablement is NOT decided here: `ENABLE`/`DISABLE
   * ROW LEVEL SECURITY` derive from the table's `rlsEnabled`, which the contract's `rls` entry drives,
   * attribute diff on the relational side.
   *
   * Rename post-pass (the index pass's structure): hash pairing pairs a
   * `not-found` and a `not-expected` policy on the SAME table whose
   * wire-name content hashes match but prefixes differ (prefix-only rename);
   * content pairing then pairs remaining wire-named-missing policies against remaining
   * extras of any name shape by verbatim content (the node-owned `contentEquals` —
   * exact→wire adoption). Multi-candidate groups pair deterministically
   * by sorted name; leftovers proceed as create/drop; an exact-named
   * missing policy never content-pairs.
   *
   * The pairing runs only when the policy allows `widening` (rename's
   * class). Without it (db-init's additive-only set), pairing degrades
   * deliberately to the additive half: the new name is CREATEd and the old
   * policy survives live until a plan that allows `widening` runs —
   * emitting an ungated widening rename would only fail at the runner's
   * class re-enforcement.
   */
  private planPostgresSchemaDiff(
    options: PlannerOptionsWithComponents,
    filteredDiffIssues: readonly SchemaDiffIssue<SqlSchemaDiffNode>[],
  ): {
    readonly calls: readonly PostgresOpFactoryCall[];
    readonly conflicts: readonly SqlPlannerConflict[];
    readonly suppressions: readonly SuppressionRecord[];
  } {
    const allowsWidening = options.policy.allowedOperationClasses.includes('widening');

    interface PolicyFinding {
      readonly node: PostgresPolicySchemaNode;
      readonly schemaForTable: string;
    }
    const missing: PolicyFinding[] = [];
    const extra: PolicyFinding[] = [];
    const changed: PolicyFinding[] = [];

    for (const issue of filteredDiffIssues) {
      // 'not-equal' is reachable for exact-named (prefix-absent) policies:
      // their isEqualTo compares content, so a same-named live policy with a
      // drifted body pairs by name and fails equality. Wire-named policies never
      // produce it — the wire name encodes the body hash, so name-equality is
      // body-equality.
      if (issueOutcome(issue) === 'not-equal') {
        const expected = issue.expected;
        PostgresPolicySchemaNode.assert(expected);
        changed.push({
          node: expected,
          schemaForTable: resolveDdlSchemaForNamespaceStorage(
            options.contract.storage,
            expected.namespaceId,
          ),
        });
      } else if (issueOutcome(issue) === 'not-found') {
        const expected = issue.expected;
        PostgresPolicySchemaNode.assert(expected);
        // expected.namespaceId is the DDL schema name (resolved during projection);
        // this re-resolution is a no-op as long as PostgresSchema.ddlSchemaName() returns this.id.
        missing.push({
          node: expected,
          schemaForTable: resolveDdlSchemaForNamespaceStorage(
            options.contract.storage,
            expected.namespaceId,
          ),
        });
      } else if (issueOutcome(issue) === 'not-expected') {
        const actual = issue.actual;
        PostgresPolicySchemaNode.assert(actual);
        extra.push({
          node: actual,
          schemaForTable: resolveDdlSchemaForNamespaceStorage(
            options.contract.storage,
            actual.namespaceId,
          ),
        });
      }
    }

    const calls: PostgresOpFactoryCall[] = [];
    const conflicts: SqlPlannerConflict[] = [];
    const suppressions: SuppressionRecord[] = [];
    const renamedExtras = new Set<PolicyFinding>();
    const renamedMissing = new Set<PolicyFinding>();
    const pairingKey = (finding: PolicyFinding, hash: string): string =>
      JSON.stringify([finding.schemaForTable, finding.node.tableName, hash]);

    if (allowsWidening) {
      const extrasByGroup = new Map<string, PolicyFinding[]>();
      for (const finding of extra) {
        const parsed = parseWireName(finding.node.name);
        if (parsed === undefined) continue;
        const key = pairingKey(finding, parsed.hash);
        const group = extrasByGroup.get(key) ?? [];
        group.push(finding);
        extrasByGroup.set(key, group);
      }
      for (const group of extrasByGroup.values()) {
        group.sort((a, b) => (a.node.name < b.node.name ? -1 : a.node.name > b.node.name ? 1 : 0));
      }

      const sortedMissing = [...missing].sort((a, b) =>
        a.node.name < b.node.name ? -1 : a.node.name > b.node.name ? 1 : 0,
      );
      for (const missingFinding of sortedMissing) {
        const parsed = parseWireName(missingFinding.node.name);
        if (parsed === undefined) continue;
        const candidates = extrasByGroup.get(pairingKey(missingFinding, parsed.hash));
        const candidate = candidates?.shift();
        if (candidate === undefined) continue;
        // Same name would never surface as missing+extra (the differ pairs by
        // name), so a matched candidate always differs in prefix only.
        renamedExtras.add(candidate);
        renamedMissing.add(missingFinding);
        calls.push(
          new RenamePostgresRlsPolicyCall(
            missingFinding.schemaForTable,
            missingFinding.node.tableName,
            candidate.node.name,
            missingFinding.node.name,
          ),
        );
      }

      // Content pairing (exact→wire convergence), after hash pairing
      // has consumed its matches: a
      // remaining wire-named-missing policy pairs with a remaining
      // extra of ANY name shape when the content matches verbatim
      // (the node-owned `contentEquals` — not the normalized hash tuple). This is how
      // replacing `@@map` with the plain head converges as one
      // `ALTER POLICY … RENAME`. Deterministic like the index pass: missing
      // already iterates sorted by name, candidates consume sorted by name.
      const sortedExtras = [...extra].sort((a, b) =>
        a.node.name < b.node.name ? -1 : a.node.name > b.node.name ? 1 : 0,
      );
      for (const missingFinding of sortedMissing) {
        if (renamedMissing.has(missingFinding)) continue;
        if (missingFinding.node.prefix === undefined) continue;
        const candidate = sortedExtras.find(
          (extraFinding) =>
            !renamedExtras.has(extraFinding) &&
            extraFinding.schemaForTable === missingFinding.schemaForTable &&
            extraFinding.node.tableName === missingFinding.node.tableName &&
            missingFinding.node.contentEquals(extraFinding.node),
        );
        if (candidate === undefined) continue;
        renamedExtras.add(candidate);
        renamedMissing.add(missingFinding);
        calls.push(
          new RenamePostgresRlsPolicyCall(
            missingFinding.schemaForTable,
            missingFinding.node.tableName,
            candidate.node.name,
            missingFinding.node.name,
          ),
        );
      }
    }

    // A changed (not-equal) policy is repaired as a PolicyReplacement —
    // DROP then CREATE under one physical name, graded as one unit by
    // gradePolicyReplacement before it becomes calls or a conflict.
    for (const finding of changed) {
      const replacement: PolicyReplacement = {
        drop: new DropPostgresRlsPolicyCall(
          finding.schemaForTable,
          finding.node.tableName,
          finding.node.name,
        ),
        create: new CreatePostgresRlsPolicyCall(
          finding.schemaForTable,
          finding.node.tableName,
          policyNodeToContractPolicy(finding.node),
        ),
      };
      const graded = gradePolicyReplacement(
        replacement,
        options.contract,
        options.policy.allowedOperationClasses,
      );
      if (graded.disposition === 'suppress') {
        suppressions.push(graded.record);
        continue;
      }
      if (graded.disposition === 'conflict') {
        conflicts.push(graded.conflict);
        continue;
      }
      calls.push(replacement.drop);
      calls.push(replacement.create);
    }

    for (const finding of missing) {
      if (renamedMissing.has(finding)) continue;
      calls.push(
        new CreatePostgresRlsPolicyCall(
          finding.schemaForTable,
          finding.node.tableName,
          policyNodeToContractPolicy(finding.node),
        ),
      );
    }
    if (allowsWidening) {
      for (const finding of extra) {
        if (renamedExtras.has(finding)) continue;
        calls.push(
          new DropPostgresRlsPolicyCall(
            finding.schemaForTable,
            finding.node.tableName,
            finding.node.name,
          ),
        );
      }
    }

    return { calls, conflicts, suppressions };
  }

  /**
   * Plans the statements against a working copy of `schema`, in order, so each rename's companions
   * are computed against the schema the earlier statements left. The diff then runs on that schema.
   */
  private planStatements(
    options: SqlMigrationPlannerPlanOptions,
    schema: PostgresDatabaseSchemaNode,
  ): Result<
    PlannedStatements<StatementCall> & {
      readonly schema: PostgresDatabaseSchemaNode;
    },
    SqlPlannerConflict
  > {
    const working = createWorkingSchema(schema);
    const ddlSchemaOf = (namespaceId: string) =>
      resolveDdlSchemaForNamespaceStorage(options.contract.storage, namespaceId);
    const planned = planStatements<StatementCall>({
      statements: options.statements.filter(isRenameStatement),
      fromContract: options.fromContract,
      contract: options.contract,
      policy: options.policy,
      ownership: { oracle: options.ownership, spaceId: options.spaceId },
      target: {
        tables: () => postgresSchemaTables(working.current, options.contract),
        namespaces: {
          createNamespaceCalls: (namespaceId) => {
            const schemaName = ddlSchemaOf(namespaceId);
            return working.current.existingSchemas.includes(schemaName)
              ? []
              : [new CreateSchemaCall(schemaName)];
          },
          moveTableCall: (move) => {
            if (options.fromContract === null) {
              throw new InvariantError('A table move is planned only from an origin contract');
            }
            const sourceContract =
              options.contract.storage.namespaces[move.from] === undefined
                ? options.fromContract
                : options.contract;
            return new SetTableSchemaCall(
              emissionSchemaForNamespace(sourceContract, move.from),
              move.table,
              ddlSchemaOf(move.to),
            );
          },
          namespaceRenameRefusal: postgresNamespaceRenameRefusal,
          renameNamespaceCall: (rename) => {
            if (options.fromContract === null) {
              throw new InvariantError(
                'A namespace rename is planned only from an origin contract',
              );
            }
            return new RenameSchemaCall(
              resolveDdlSchemaForNamespaceStorage(options.fromContract.storage, rename.from),
              ddlSchemaOf(rename.to),
            );
          },
        },
        renameTableCall: (rename) =>
          postgresTableRenameCall({
            previous: working.current,
            contract: options.contract,
            rename,
            frameworkComponents: options.frameworkComponents,
          }),
        renameColumnCall: (rename) =>
          postgresColumnRenameCall({
            previous: working.current,
            contract: options.contract,
            rename,
            frameworkComponents: options.frameworkComponents,
          }),
        apply: (call) => working.apply(call),
      },
    });
    if (!planned.ok) return planned;
    return ok({ ...planned.value, schema: working.current });
  }

  private ensureAdditivePolicy(policy: MigrationOperationPolicy) {
    if (!policy.allowedOperationClasses.includes('additive')) {
      return plannerFailure([
        {
          kind: 'MIGRATION.POLICY_VIOLATION',
          summary: 'Migration planner requires additive operations be allowed',
          why: 'The planner requires the "additive" operation class to be allowed in the policy.',
        },
      ]);
    }
    return null;
  }
}

/**
 * The DDL schemas in which the origin contract declares tables; none without an origin contract.
 * A namespace with no tables, such as the `public` the target always adds, owns nothing.
 */
function originSchemaNames(fromContract: Contract<SqlStorage> | null): readonly string[] {
  if (fromContract === null) return [];
  return Object.entries(fromContract.storage.namespaces)
    .filter(
      ([namespaceId, namespace]) =>
        namespaceId !== UNBOUND_NAMESPACE_ID &&
        Object.keys(namespace.entries.table ?? {}).length > 0,
    )
    .map(([namespaceId]) => resolveDdlSchemaForNamespaceStorage(fromContract.storage, namespaceId));
}

/** The extensions the origin contract declares, in any namespace; none without an origin contract. */
function originExtensionNames(fromContract: Contract<SqlStorage> | null): readonly string[] {
  if (fromContract === null) return [];
  return Object.values(fromContract.storage.namespaces).flatMap((namespace) =>
    Object.keys(namespace.entries['extension'] ?? {}),
  );
}

/**
 * The namespaces the destination declares and the origin does not, other than `public` and those a
 * statement renames a namespace to: the new names a rename of a removed namespace may give it.
 */
function addedNamespaceIds(options: SqlMigrationPlannerPlanOptions): readonly string[] {
  const { fromContract } = options;
  if (fromContract === null) return [];
  const renamedTo = new Set<string>(
    options.statements.flatMap((statement) =>
      statement.kind === 'rename' && statement.entity === 'namespace' ? [statement.to] : [],
    ),
  );
  return Object.keys(options.contract.storage.namespaces).filter(
    (namespaceId) =>
      namespaceId !== UNBOUND_NAMESPACE_ID &&
      namespaceId !== DEFAULT_NAMESPACE_ID &&
      !renamedTo.has(namespaceId) &&
      !Object.hasOwn(fromContract.storage.namespaces, namespaceId),
  );
}

/** Every DDL schema the contract declares, with or without tables. */
function declaredSchemaNames(contract: Contract<SqlStorage>): ReadonlySet<string> {
  return new Set(
    Object.keys(contract.storage.namespaces)
      .filter((namespaceId) => namespaceId !== UNBOUND_NAMESPACE_ID)
      .map((namespaceId) => resolveDdlSchemaForNamespaceStorage(contract.storage, namespaceId)),
  );
}

/**
 * The live schemas the origin contract declares and the destination does not: each is dropped,
 * its tables first, each table a data-loss question.
 */
function removedNamespaceSchemas(
  options: SqlMigrationPlannerPlanOptions,
  schema: PostgresDatabaseSchemaNode,
): readonly string[] {
  const destination = declaredSchemaNames(options.contract);
  return originSchemaNames(options.fromContract).filter(
    (schemaName) =>
      schemaName !== DEFAULT_NAMESPACE_ID &&
      !destination.has(schemaName) &&
      ownEntry(schema.namespaces, schemaName) !== undefined,
  );
}

/**
 * The issue a schema of the origin contract raises for itself when the destination declares no
 * tables there, which would cover the issues of its tables: they are kept instead, so each table is
 * dropped and asked about on its own, and a removed schema is dropped after them.
 */
function isOriginNamespaceIssue(
  issue: SchemaDiffIssue<SqlSchemaDiffNode>,
  originSchemas: readonly string[],
): boolean {
  const node = issueNode(issue);
  return (
    node !== undefined &&
    node.nodeKind === PostgresSchemaNodeKind.namespace &&
    originSchemas.includes(issue.path[1] ?? '')
  );
}

/** A removed schema that stays because another contract space declares it. */
function keptSchema(options: SqlMigrationPlannerPlanOptions, schemaName: string): boolean {
  if (options.fromContract === null) return true;
  const namespaceId = resolveNamespaceIdForDdlSchema(options.fromContract, schemaName);
  return (
    otherSpaceDeclaring({ oracle: options.ownership, spaceId: options.spaceId }, namespaceId) !==
    undefined
  );
}

function dropRemovedSchemasStrategy(schemaNames: readonly string[]): CallMigrationStrategy {
  return (issues) =>
    schemaNames.length === 0
      ? { kind: 'no_match' }
      : { kind: 'match', issues, calls: schemaNames.map((name) => new DropSchemaCall(name)) };
}

type StatementCall =
  | RenameTableCall
  | RenameColumnCall
  | CreateSchemaCall
  | SetTableSchemaCall
  | RenameSchemaCall;

/**
 * Why a namespace cannot be renamed: `public` is the default schema Prisma owns and Postgres puts
 * on every search path, and a schema another contract space declares would be renamed for it too.
 */
function postgresNamespaceRenameRefusal(rename: NamespaceRename): TargetRefusal | undefined {
  const reason = `"${DEFAULT_NAMESPACE_ID}" is the default schema of every Postgres database`;
  if (rename.from === DEFAULT_NAMESPACE_ID) {
    return {
      reason,
      fix: `Prisma owns schema "${rename.from}", and Postgres puts it on every search path, so a migration does not rename it. Move each model to the new namespace with --rename <Model>:${rename.to}.<Model> instead.`,
    };
  }
  if (rename.to === DEFAULT_NAMESPACE_ID) {
    return {
      reason,
      fix: `Every Postgres database already has schema "${rename.to}", so no schema can be renamed to it. Move each model with --rename ${rename.from}.<Model>:<Model> instead.`,
    };
  }
  return undefined;
}

/**
 * A diff issue whose node is an RLS policy — the structural half of the one
 * combined tree diff, routed to `planPostgresSchemaDiff` instead of
 * `planIssues`.
 */
function isPolicyDiffIssue(issue: SchemaDiffIssue<SqlSchemaDiffNode>): boolean {
  const node = issue.expected ?? issue.actual;
  return node !== undefined && PostgresPolicySchemaNode.is(node);
}

/**
 * Postgres refuses these statements while a policy uses the object they touch:
 * - dropping a column (2BP01) or changing its type (0A000);
 * - dropping a table that a policy on another table uses (2BP01); a table's own policies go with it;
 * - dropping a native enum type (2BP01);
 * - a destructive codec type operation (a `RawSqlCall` on a type), such as dropping or rebuilding
 *   the type (2BP01) or changing a composite type's attribute type (0A000). Additive and widening
 *   type operations, such as adding an enum value or renaming the type, go through.
 *
 * So every policy drop moves to just before the first structural call that a policy can block.
 * Without such a call, the policy calls keep their place after the structural calls.
 */
function movePolicyDropsBeforeBlockedDdl(
  structural: readonly PostgresOpFactoryCall[],
  policyCalls: readonly PostgresOpFactoryCall[],
): {
  readonly structural: readonly PostgresOpFactoryCall[];
  readonly policyCalls: readonly PostgresOpFactoryCall[];
} {
  const firstBlockable = structural.findIndex(policyCanBlock);
  if (firstBlockable === -1) {
    return { structural, policyCalls };
  }
  const isPolicyDrop = (call: PostgresOpFactoryCall) => call instanceof DropPostgresRlsPolicyCall;
  return {
    structural: [
      ...structural.slice(0, firstBlockable),
      ...policyCalls.filter(isPolicyDrop),
      ...structural.slice(firstBlockable),
    ],
    policyCalls: policyCalls.filter((call) => !isPolicyDrop(call)),
  };
}

function policyCanBlock(call: PostgresOpFactoryCall): boolean {
  if (call instanceof RawSqlCall) {
    return call.operationClass === 'destructive' && call.op.target.details?.objectType === 'type';
  }
  return (
    call instanceof DropColumnCall ||
    call instanceof AlterColumnTypeCall ||
    call instanceof DropTableCall ||
    call instanceof DropNativeEnumTypeCall
  );
}

/** The live tables a plan leaves alone because they have the name of a view the contract declares. */
interface KeptTables {
  has(ddlSchemaName: string, tableName: string): boolean;
  /** Whether an issue is about such a table, a part of one, or an enum type that one of its columns uses: PostgreSQL refuses to drop that type. */
  keeps(issue: SchemaDiffIssue<SqlSchemaDiffNode>): boolean;
}

/**
 * The tables of the start tree that have the name of a view this contract declares and that the origin contract doesn't declare as Prisma's to manage. Someone else put such a table there, and dropping it would lose its rows; or it is a view, which 8.0 could only declare as an `external` or `observed` table. A managed table of the origin became a view, and is dropped as any table the contract no longer declares.
 */
function unmanagedTablesUnderViewNames(
  issues: readonly SchemaDiffIssue<SqlSchemaDiffNode>[],
  options: SqlMigrationPlannerPlanOptions,
): KeptTables {
  const tables = issues.flatMap((issue) => {
    const node = issueNode(issue);
    const [, schemaName, name] = issue.path;
    return issueOutcome(issue) === 'not-expected' &&
      node !== undefined &&
      PostgresTableSchemaNode.is(node) &&
      schemaName !== undefined &&
      name !== undefined &&
      declaredViewAt(options.contract, schemaName, name) !== undefined &&
      !declaresManagedTableAt(
        options.fromContract,
        schemaNameBeforeRenames(schemaName, options.statements),
        name,
      )
      ? [{ schemaName, table: node }]
      : [];
  });
  const has = (ddlSchemaName: string, tableName: string) =>
    tables.some(
      ({ schemaName, table }) => schemaName === ddlSchemaName && table.name === tableName,
    );
  return {
    has,
    keeps: (issue) => {
      const node = issueNode(issue);
      const [, schemaName, name] = issue.path;
      if (issueOutcome(issue) !== 'not-expected' || schemaName === undefined) return false;
      if (node !== undefined && PostgresNativeEnumSchemaNode.is(node)) {
        return tables.some(({ table }) =>
          Object.values(table.columns).some(
            ({ reportedType }) =>
              reportedType?.kind === 'enum' &&
              reportedType.schema === schemaName &&
              reportedType.name === node.typeName,
          ),
        );
      }
      return name !== undefined && has(schemaName, name);
    },
  };
}

/** What a plan says about its operations, by their position, moved behind `count` steps that come first. */
function shiftedOperations(
  count: number,
  {
    appliedStatements,
    dataLoss,
    accessChanges,
    temporaryValues,
  }: Pick<
    Extract<PostgresPlanResult, { readonly kind: 'success' }>,
    'appliedStatements' | 'dataLoss' | 'accessChanges' | 'temporaryValues'
  >,
) {
  const shifted = <Entry extends { readonly operationIndex: number }>(entries: readonly Entry[]) =>
    entries.map((entry) => ({ ...entry, operationIndex: entry.operationIndex + count }));
  return {
    appliedStatements: appliedStatements.map((applied) => ({
      ...applied,
      operationIndexes: applied.operationIndexes.map((index) => index + count),
    })),
    dataLoss: shifted(dataLoss),
    accessChanges: shifted(accessChanges),
    temporaryValues: shifted(temporaryValues),
  };
}

/** Whether a schema of the start tree holds a view, which no plan drops, so that the schema can't be dropped either. */
function holdsView(schema: PostgresDatabaseSchemaNode, schemaName: string): boolean {
  return Object.values(ownEntry(schema.namespaces, schemaName)?.views ?? {}).some(
    ({ occupiedBy }) => occupiedBy === undefined,
  );
}

/** The name a schema of the origin contract has after the namespace renames of the plan. */
function schemaNameAfterRenames(
  schemaName: string,
  statements: readonly ResolvedMigrationStatement[],
): string {
  return statements.reduce(
    (name, statement) =>
      statement.kind === 'rename' && statement.entity === 'namespace' && statement.from === name
        ? statement.to
        : name,
    schemaName,
  );
}

/** The name a schema had before the namespace renames of the plan. */
function schemaNameBeforeRenames(
  schemaName: string,
  statements: readonly ResolvedMigrationStatement[],
): string {
  return statements.reduceRight(
    (name, statement) =>
      statement.kind === 'rename' && statement.entity === 'namespace' && statement.to === name
        ? statement.from
        : name,
    schemaName,
  );
}

/**
 * The namespace a live schema stands for: the destination's, or, for a schema only the origin
 * declares, such as one the destination removed, the origin's.
 */
function namespaceIdOfSchema(
  options: SqlMigrationPlannerPlanOptions,
  ddlSchemaName: string,
): string {
  const namespaceId = resolveNamespaceIdForDdlSchema(options.contract, ddlSchemaName);
  if (
    namespaceId !== UNBOUND_NAMESPACE_ID ||
    ddlSchemaName === DEFAULT_NAMESPACE_ID ||
    options.fromContract === null
  ) {
    return namespaceId;
  }
  return resolveNamespaceIdForDdlSchema(options.fromContract, ddlSchemaName);
}

/**
 * Drops a `not-expected` issue when it is a whole extra storage entity (a table
 * or a native enum) that some space in the composition owns. Each such node
 * yields its own storage coordinate (see {@link postgresNodeStorageCoordinate}),
 * so `declaresEntity` answers over the whole composition on one uniform
 * coordinate: a positive answer means a sibling owns this entity here — leave
 * it; a negative answer means a genuine orphan — drop it. A node with no storage
 * coordinate (a namespace, or a deeper column/constraint drift on an owned
 * table) is this space's own and is always kept. No oracle ⇒ keep everything.
 */
function retainUnownedExtras(
  issues: readonly SchemaDiffIssue<SqlSchemaDiffNode>[],
  ownership: SchemaOwnership | undefined,
  namespaceIdOf: (ddlSchemaName: string) => string,
): readonly SchemaDiffIssue<SqlSchemaDiffNode>[] {
  if (ownership === undefined) return issues;
  return issues.filter((issue) => {
    if (issueOutcome(issue) !== 'not-expected') return true;
    const node = issueNode(issue);
    if (node === undefined) return true;
    const coordinate = postgresNodeStorageCoordinate(node);
    if (coordinate === undefined) return true;
    if (PostgresExtensionSchemaNode.is(node)) return true;
    const ddlSchemaName = issueSchemaName(issue);
    if (ddlSchemaName === undefined) return true;
    return !ownership.declaresEntity({ namespaceId: namespaceIdOf(ddlSchemaName), ...coordinate });
  });
}

/**
 * Returns the one namespace node the relational strategy layer probes for
 * live-table existence and reads codec-hook context off — the namespace
 * matching the planner's resolved schema name, or the first namespace when
 * none matches. `undefined` when the tree has no namespaces, so the strategy
 * context uses its empty-schema default.
 *
 * The relational strategies key tables by bare name, so they can only probe one
 * namespace at a time; probing across every namespace at once is future work.
 *
 * Returns the real `PostgresNamespaceSchemaNode` reference rather than a
 * projection: `storageTypePlanCallStrategy` hands this same value to codec
 * `planTypeOperations` hooks as `schema`, and hooks read the Postgres-specific
 * `nativeEnums` field off it (via `PostgresNamespaceSchemaNode.is`) to decide
 * whether a native enum type already exists — a projection that only copies
 * `tables` would silently drop that signal. `StrategyContext.schema`'s
 * declared type (`SqlSchemaIR`, shared with SQLite's flat shape) doesn't
 * capture this, so the return is `blindCast` the same way `namespaceSchemaNodes`
 * in the family's relational walk already treats a namespace node as a
 * structurally-`SqlSchemaIR`-shaped value.
 */
function relationalNamespaceNode(
  schema: PostgresDatabaseSchemaNode,
  schemaName: string,
): SqlSchemaIR | undefined {
  const namespaceNodes = Object.values(schema.namespaces);
  const namespaceNode =
    namespaceNodes.find((node) => node.schemaName === schemaName) ?? namespaceNodes[0];
  if (namespaceNode === undefined) return undefined;
  return blindCast<
    SqlSchemaIR,
    'PostgresNamespaceSchemaNode carries tables (+ nativeEnums, read by codec hooks via PostgresNamespaceSchemaNode.is) structurally compatible with the SqlSchemaIR shape the strategy layer declares'
  >(namespaceNode);
}

/**
 * A drifted exact-named policy's repair: DROP then CREATE under ONE
 * physical name. The two calls are one unit — splitting them (suppressing
 * the drop, keeping the create) yields a plan whose create fails its own
 * "policy does not exist" precheck at apply time.
 */
interface PolicyReplacement {
  readonly drop: DropPostgresRlsPolicyCall;
  readonly create: CreatePostgresRlsPolicyCall;
}

type PolicyReplacementDisposition =
  | { readonly disposition: 'plan' }
  | { readonly disposition: 'suppress'; readonly record: SuppressionRecord }
  | { readonly disposition: 'conflict'; readonly conflict: SqlPlannerConflict };

/**
 * Grades a {@link PolicyReplacement} as one unit against the table's
 * control policy, BEFORE the pair becomes calls or a conflict. This runs
 * ahead of `partitionCallsByControlPolicy`, which later re-grades the
 * surviving calls per-call — a no-op here, since only managed units
 * survive this grading.
 *
 * A replacement is deliberately STRICTER than the shared
 * `callAllowedUnderControlPolicy` rule: `tolerated` permits whole-object
 * creation, but a replacement's create is the second half of a repair of
 * an existing object, not a new object — so ANY non-managed control
 * (external, observed, tolerated) suppresses the whole unit. Drift on an
 * object the plan does not manage is reported, never repaired; the
 * suppression subject names the drifted policy (`rlsPolicy`) so the
 * report says which policy drifted, matching the conflict path's
 * `location.rlsPolicy`.
 */
function gradePolicyReplacement(
  replacement: PolicyReplacement,
  contract: Contract<SqlStorage>,
  allowedOperationClasses: readonly MigrationOperationClass[],
): PolicyReplacementDisposition {
  const subject = resolvePostgresCallControlPolicySubject(replacement.drop, contract);
  const controlPolicy = governingControlPolicy(subject, contract.defaultControlPolicy);
  if (controlPolicy !== 'managed') {
    return {
      disposition: 'suppress',
      record: {
        subject:
          subject === undefined
            ? undefined
            : { ...subject, rlsPolicy: replacement.drop.policyName },
        policy: controlPolicy,
        factoryName: undefined,
        createsNewObject: false,
      },
    };
  }
  if (!allowedOperationClasses.includes('widening')) {
    return {
      disposition: 'conflict',
      conflict: conflictForDisallowedCall(replacement.drop, allowedOperationClasses),
    };
  }
  return { disposition: 'plan' };
}

/**
 * Rebuilds the `PostgresRlsPolicy` contract entity `CreatePostgresRlsPolicyCall`
 * carries (its `renderTypeScript`/`createRlsPolicy` paths serialize the whole
 * entity, `namespaceId` included). This reconstructs rather than looking the
 * original up in the contract on purpose: the diff node's `namespaceId` is the
 * *resolved DDL schema* (set when the expected tree was built), which is the
 * value the emitted op must carry; the contract-stored entity holds the raw,
 * pre-resolution coordinate, so a lookup would change the migration output.
 */
function policyNodeToContractPolicy(node: PostgresPolicySchemaNode): PostgresRlsPolicy {
  return new PostgresRlsPolicy({
    naming: namingOf(node.name, node.prefix),
    tableName: node.tableName,
    namespaceId: node.namespaceId,
    operation: node.operation,
    roles: [...node.roles],
    using: node.using,
    withCheck: node.withCheck,
    permissive: node.permissive,
  });
}
