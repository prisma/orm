/**
 * Migration strategies.
 *
 * Each strategy examines the node-typed diff-issue list, consumes issues it
 * handles, and returns the `PostgresOpFactoryCall[]` to address them. The
 * issue planner runs each strategy in order and routes whatever's left
 * through `mapNodeIssueToCall`.
 *
 * The full ordered list is exported as `postgresPlannerStrategies` and is
 * used unchanged by both `migration plan` and `db update` / `db init`. The
 * two journeys differ only in `policy.allowedOperationClasses`:
 *
 * - When `'data'` is in the policy, data-safe strategies (NOT NULL backfill,
 *   nullability tightening, unsafe type changes) emit
 *   `DataTransformCall` placeholders that the user fills in.
 * - When `'data'` is excluded, those strategies short-circuit so the
 *   downstream strategies (codec-hook type ops and temp-default backfill)
 *   and `mapNodeIssueToCall` defaults emit direct DDL instead.
 *
 * Structural decisions (type/nullability drift, DDL fragments) read the diff
 * node pair and resolve column DDL from the node's `codecRef` (`column-ddl-
 * rendering.ts`). The retained subsystems — codec type-operations
 * (`storageTypePlanCallStrategy`) and the NOT-NULL temp-default deferred DDL
 * (`notNullAddColumnCallStrategy`) — keep reading the contract + codec hooks
 * via `StrategyContext`, per the slice's scope (see `diff-database-schema.ts`
 * / the slice spec).
 */

import { type Contract, UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import {
  type CodecControlHooks,
  columnTakesTemporaryValue,
  type FieldStatementColumns,
  type SqlMigrationPlanOperation,
  type SqlPlannerConflict,
  type StatementColumn,
  UnfilledValue,
  type VariantRequiredColumn,
  variantRequiredColumn,
} from '@internal/family-sql/control';
import type { DataType, TypeLookups } from '@internal/framework-components/codec';
import type { TargetBoundComponentDescriptor } from '@internal/framework-components/components';
import type { SchemaDiffIssue } from '@internal/framework-components/control';
import {
  issueOutcome,
  type MigrationOperationPolicy,
} from '@internal/framework-components/control';
import type { SqlStorage, StorageTable, StorageTypeInstance } from '@internal/sql-contract/types';
import * as contractFree from '@internal/sql-relational-core/contract-free';
import {
  composeCheckWirePrefix,
  computeCheckContentHash,
  formatWireName,
} from '@internal/sql-schema-ir/naming';
import {
  RelationalSchemaNodeKind,
  type SqlCheckConstraintIR,
  type SqlColumnIR,
  type SqlForeignKeyIR,
  type SqlSchemaIR,
  sqlColumnTypesEqual,
} from '@internal/sql-schema-ir/types';
import { blindCast } from '@internal/utils/casts';
import { postgresRenderCheckExpressions } from '../check-expressions';
import { isPostgresSchema } from '../postgres-schema';
import type { PostgresDatabaseSchemaNode } from '../schema-ir/postgres-database-schema-node';
import { hasAutoincrementDefault } from './autoincrement-widths';
import {
  renderColumnAlterType,
  renderColumnDdl,
  resolveColumnTemporaryDefault,
} from './column-ddl-rendering';
import { resolveNamespaceIdForDdlSchema } from './control-policy';
import {
  emissionSchemaName,
  issueColumnName,
  issueNode,
  issueSchemaName,
  issueTableName,
} from './issue-planner';
import {
  AddCheckConstraintCall,
  AddColumnCall,
  AddColumnWithTemporaryDefaultCall,
  AddRequiredColumnToEmptyTableCall,
  AlterColumnTypeCall,
  DataTransformCall,
  DropNotNullCall,
  FillVariantColumnCall,
  type PostgresOpFactoryCall,
  RawSqlCall,
  SetNotNullCall,
} from './op-factory-call';
import type { CheckRequiredColumn } from './operations/constraints';
import { buildTargetDetails, type PostgresPlanTargetDetails } from './planner-target-details';
import { primaryKeyChangeStrategy } from './primary-key-change';
import { isSafeTypeWidening } from './safe-widenings';

/**
 * Look up a storage table by its explicit namespace coordinate. Returns
 * `undefined` when the namespace has no table by that name (or no such
 * namespace exists). Callers that get `undefined` MUST treat it as an
 * explicit conflict — never silently fall back to a global default
 * schema or a name-only walk, because that footgun would resolve a
 * stale or duplicate table name to whichever namespace the iteration
 * order surfaced first (a real data-loss hazard in multi-namespace
 * contracts where two namespaces can carry the same table name).
 */
export function tableAt(
  storage: SqlStorage,
  namespaceId: string,
  tableName: string,
): StorageTable | undefined {
  const ns = storage.namespaces[namespaceId];
  if (ns === undefined) return undefined;
  return ns.entries.table?.[tableName];
}

/**
 * Resolve the DDL schema name for a namespace coordinate. Postgres-aware
 * namespaces dispatch to their polymorphic `ddlSchemaName` override —
 * named schemas return their own id; the unbound singleton returns
 * `UNBOUND_NAMESPACE_ID`. Legacy single-namespace contracts whose
 * `unbound` slot is the framework-default `SqlUnboundNamespace`
 * (rather than the Postgres-aware `PostgresUnboundSchema`) flow the
 * coordinate through unchanged so downstream `qualifyTableName`
 * resolves polymorphically.
 */
export function resolveDdlSchemaForNamespace(ctx: StrategyContext, namespaceId: string): string {
  const namespace = ctx.toContract.storage.namespaces[namespaceId];
  if (isPostgresSchema(namespace)) {
    return namespace.ddlSchemaName(ctx.toContract.storage);
  }
  return namespaceId;
}

/**
 * Recovers the contract namespace id for a DDL schema name embedded in a
 * diff-issue path (`path[1]`). The strategies need the CONTRACT column/table
 * (for codec-hook reads and eligibility probes the retained subsystems still
 * run) even though the issue itself only carries the resolved DDL schema —
 * this is the reverse of `resolveDdlSchemaForNamespace`.
 */
function namespaceIdForDdlSchema(ctx: StrategyContext, ddlSchemaName: string): string {
  return resolveNamespaceIdForDdlSchema(ctx.toContract, ddlSchemaName);
}

// ============================================================================
// Strategy types
// ============================================================================

/** `allowed`, or why the plan may not drop a foreign key: the control policy keeps it away from the table, or another contract space owns the table. */
export type ForeignKeyDropAuthority = 'allowed' | 'controlPolicy' | 'otherSpace' | 'underViewName';

/**
 * Context passed to each migration strategy.
 *
 * Strategies read the source (`fromContract`), target (`toContract`), current
 * database state (`schema`), operation policy (`policy`), and component list
 * (`frameworkComponents`) to make planning decisions. `fromContract` is null
 * when no prior contract is available (`db init`, or `db update` on a
 * database whose signature names no readable contract), where the current DB
 * state is approximated via `schema`.
 */
export interface StrategyContext {
  readonly toContract: Contract<SqlStorage>;
  readonly fromContract: Contract<SqlStorage> | null;
  readonly schemaName: string;
  readonly codecHooks: ReadonlyMap<string, CodecControlHooks>;
  /** The composed stack's codecs and data types, which write each column's type. */
  readonly types: TypeLookups;
  /** One namespace of the start state, for probes by bare table name in the planned namespace. */
  readonly schema: SqlSchemaIR;
  /** The whole start tree of the plan, every namespace. */
  readonly startTree: PostgresDatabaseSchemaNode;
  /** The whole end tree of the plan, every namespace. */
  readonly endTree: PostgresDatabaseSchemaNode;
  /** The DDL schemas whose live objects the plan owns: a live table in one that the contract leaves out is dropped when the policy allows it. */
  readonly ownedSchemas: ReadonlySet<string>;
  /** Every issue of the plan, including those earlier strategies consumed. */
  readonly allIssues: readonly SchemaDiffIssue[];
  /** Whether the plan may drop a foreign key of the start tree, by the control policy and contract-space ownership rules that filtered the plan's issues. */
  readonly foreignKeyDropAuthority: (
    ddlSchemaName: string,
    tableName: string,
    foreignKey: SqlForeignKeyIR,
  ) => ForeignKeyDropAuthority;
  readonly policy: MigrationOperationPolicy;
  readonly frameworkComponents: ReadonlyArray<TargetBoundComponentDescriptor<'sql', string>>;
  /** The columns of the fields `--convert` and `--backfill` statements name. */
  readonly statementColumns: FieldStatementColumns;
  /** The data types of the stack, which read a type as a migration writes it. */
  readonly dataTypes: readonly DataType[];
}

// ============================================================================
// Call strategies (for issue planner)
// ============================================================================

/**
 * Consumes node-typed diff issues (`SchemaDiffIssue`, from the one differ —
 * `buildPostgresPlanDiff`), reading the issue's node pair for structural
 * decisions and resolving column DDL from the node's `codecRef`. The
 * retained subsystems (codec type-operations, the NOT-NULL temp-default
 * backfill) keep reading the contract via `StrategyContext`.
 */
export type CallMigrationStrategy = (
  issues: readonly SchemaDiffIssue[],
  context: StrategyContext,
) =>
  | {
      kind: 'match';
      issues: readonly SchemaDiffIssue[];
      calls: readonly PostgresOpFactoryCall[];
      /**
       * `true` for strategies that emit cohesive sequential recipes whose
       * calls must stay contiguous and in the returned order — e.g.
       * `notNullBackfillCallStrategy` (addColumn → dataTransform → setNotNull).
       * Defaults to `false`, which lets `planIssues` hoist individual calls
       * into their DDL sequencing bucket.
       */
      recipe?: boolean;
      /** Changes the strategy recognises but refuses to plan; the plan fails with them. */
      conflicts?: readonly SqlPlannerConflict[];
    }
  | { kind: 'no_match' };

/** A `not-equal` column issue whose node pair is narrowed to `SqlColumnIR`. */
function columnNodePair(
  issue: SchemaDiffIssue,
): { readonly expected: SqlColumnIR; readonly actual: SqlColumnIR } | undefined {
  const node = issueNode(issue);
  if (node === undefined || node.nodeKind !== RelationalSchemaNodeKind.column) return undefined;
  if (issue.expected === undefined || issue.actual === undefined) return undefined;
  return {
    expected: blindCast<SqlColumnIR, 'a column diff node is always a SqlColumnIR'>(issue.expected),
    actual: blindCast<SqlColumnIR, 'a column diff node is always a SqlColumnIR'>(issue.actual),
  };
}

/** The `--backfill` statement's column an issue is about, if a statement names it. */
function backfilled(
  ctx: StrategyContext,
  ddlSchemaName: string,
  tableName: string,
  columnName: string,
): StatementColumn | undefined {
  const namespaceId = namespaceIdForDdlSchema(ctx, ddlSchemaName);
  return ctx.statementColumns.backfill.find(
    (column) =>
      column.namespaceId === namespaceId &&
      column.table === tableName &&
      column.column === columnName,
  );
}

/**
 * Handles a required column with no default added to an existing table, for a field a
 * `--backfill` statement names: a nullable add, a data transform whose slots the user fills, then
 * `SET NOT NULL`. Every other such column is left to `notNullAddColumnCallStrategy`.
 */
export const notNullBackfillCallStrategy: CallMigrationStrategy = (issues, ctx) => {
  if (!ctx.policy.allowedOperationClasses.includes('data')) return { kind: 'no_match' };

  const matched: SchemaDiffIssue[] = [];
  const calls: PostgresOpFactoryCall[] = [];

  for (const issue of issues) {
    if (issueOutcome(issue) !== 'not-found') continue;
    const node = issueNode(issue);
    if (node === undefined || node.nodeKind !== RelationalSchemaNodeKind.column) continue;
    const expected = blindCast<
      SqlColumnIR,
      'a not-found column issue always carries the expected column node'
    >(issue.expected);
    if (expected.nullable !== false || expected.resolvedDefault !== undefined) continue;

    const ddlSchemaName = issueSchemaName(issue);
    const tableName = issueTableName(issue);
    if (ddlSchemaName === undefined || tableName === undefined) continue;
    const named = backfilled(ctx, ddlSchemaName, tableName, expected.name);
    if (named === undefined) continue;
    const schemaName = emissionSchemaName(ctx, ddlSchemaName);
    const slot = named.text;

    matched.push(issue);
    const ddl = renderColumnDdl(expected.name, expected);
    const nullableSpec = contractFree.col(ddl.name, ddl.type, {
      ...(ddl.codecRef !== undefined ? { codecRef: ddl.codecRef } : {}),
    });
    calls.push(
      new AddColumnCall(schemaName, tableName, nullableSpec, ctx.dataTypes),
      new DataTransformCall(
        `backfill-${tableName}-${expected.name}`,
        `${slot}:check`,
        `${slot}:run`,
        'data',
        { schema: schemaName, table: tableName, column: expected.name },
      ),
      new SetNotNullCall(schemaName, tableName, expected.name),
    );
  }

  if (matched.length === 0) return { kind: 'no_match' };
  return {
    kind: 'match',
    issues: issues.filter((i) => !matched.includes(i)),
    calls,
    recipe: true,
  };
};

/**
 * Handles a `not-equal` column issue whose type differs, for a field a `--convert` statement names,
 * in a plan that may include `data` operations: `migration plan`. The alter is classed `data` and
 * its USING clause is a slot the user fills with the conversion. A known-safe widening needs no
 * conversion and is left to `mapNodeIssueToCall`, as is every type change no statement names: a
 * direct alter, `widening` or `destructive`, which the plan asks about.
 *
 * One node issue can carry both type and nullability drift, so the strategy also emits the
 * nullability change: `SET NOT NULL` after the alter, whose conversion can map NULL to a value.
 */
/** A field as a statement names it: with its namespace only when the contract has several. */
export const typeChangeCallStrategy: CallMigrationStrategy = (issues, ctx) => {
  if (ctx.fromContract === null || !ctx.policy.allowedOperationClasses.includes('data')) {
    return { kind: 'no_match' };
  }

  const matched: SchemaDiffIssue[] = [];
  const calls: PostgresOpFactoryCall[] = [];

  for (const issue of issues) {
    if (issueOutcome(issue) !== 'not-equal') continue;
    const pair = columnNodePair(issue);
    if (pair === undefined) continue;
    const { expected, actual } = pair;
    if (sqlColumnTypesEqual(expected, actual)) continue;
    const ddlSchemaName = issueSchemaName(issue);
    const tableName = issueTableName(issue);
    if (ddlSchemaName === undefined || tableName === undefined) continue;
    const namespaceId = namespaceIdForDdlSchema(ctx, ddlSchemaName);
    const converted = ctx.statementColumns.convert.find(
      (column) =>
        column.namespaceId === namespaceId &&
        column.table === tableName &&
        column.column === expected.name,
    );
    if (converted === undefined) continue;
    if (isSafeTypeWidening(actual, expected)) {
      continue;
    }

    const schemaName = emissionSchemaName(ctx, ddlSchemaName);
    matched.push(issue);
    calls.push(
      new AlterColumnTypeCall({
        schemaName,
        tableName,
        columnName: expected.name,
        type: renderColumnAlterType(expected),
        using: {
          kind: 'placeholder',
          slot: `${converted.text}:convert`,
        },
        ...(expected.catalogText !== undefined ? { raw: true as const } : {}),
        dataTypes: ctx.dataTypes,
        ownsAutoincrementSequence: hasAutoincrementDefault(actual),
      }),
    );
    if (expected.nullable !== actual.nullable) {
      calls.push(
        expected.nullable
          ? new DropNotNullCall(schemaName, tableName, expected.name)
          : new SetNotNullCall(schemaName, tableName, expected.name),
      );
    }
  }

  if (matched.length === 0) return { kind: 'no_match' };
  return {
    kind: 'match',
    issues: issues.filter((i) => !matched.includes(i)),
    calls,
    recipe: true,
  };
};

/**
 * Handles a `not-equal` column issue whose type did not change but which becomes required, for a
 * field a `--backfill` statement names: a data transform whose slots the user fills with values for
 * the NULLs, then `SET NOT NULL`. Every other such column gets the direct `SET NOT NULL` of
 * `mapNodeIssueToCall`. A type-changed issue's nullability is handled by `typeChangeCallStrategy`
 * or the direct alter.
 */
export const nullableTighteningCallStrategy: CallMigrationStrategy = (issues, ctx) => {
  if (!ctx.policy.allowedOperationClasses.includes('data')) return { kind: 'no_match' };

  const matched: SchemaDiffIssue[] = [];
  const calls: PostgresOpFactoryCall[] = [];

  for (const issue of issues) {
    if (issueOutcome(issue) !== 'not-equal') continue;
    const pair = columnNodePair(issue);
    if (pair === undefined) continue;
    const { expected, actual } = pair;
    if (!sqlColumnTypesEqual(expected, actual)) continue; // typeChangeCallStrategy's concern
    if (expected.nullable !== false || actual.nullable !== true) continue;

    const ddlSchemaName = issueSchemaName(issue);
    const tableName = issueTableName(issue);
    if (ddlSchemaName === undefined || tableName === undefined) continue;
    const named = backfilled(ctx, ddlSchemaName, tableName, expected.name);
    if (named === undefined) continue;
    const schemaName = emissionSchemaName(ctx, ddlSchemaName);
    const slot = named.text;

    matched.push(issue);
    calls.push(
      new DataTransformCall(
        `handle-nulls-${tableName}-${expected.name}`,
        `${slot}:check`,
        `${slot}:run`,
        'data',
        { schema: schemaName, table: tableName, column: expected.name },
      ),
      new SetNotNullCall(schemaName, tableName, expected.name),
    );
  }

  if (matched.length === 0) return { kind: 'no_match' };
  return {
    kind: 'match',
    issues: issues.filter((i) => !matched.includes(i)),
    calls,
    recipe: true,
  };
};

/** A derived check that requires a column in the rows of variants, with what its precheck reads. */
interface VariantRequiredCheck {
  readonly issue: SchemaDiffIssue;
  readonly schemaName: string;
  readonly namespaceId: string;
  readonly tableName: string;
  readonly check: SqlCheckConstraintIR;
  readonly required: VariantRequiredColumn;
  readonly requiredColumn: CheckRequiredColumn;
}

/**
 * The check a `not-found` issue adds, when it is the derived check that requires a column in the rows of variants sharing their base's table (ADR 309): for some column, the destination contract has variants whose required field it stores, and the check the target derives for them has this check's whole name, its prefix and the hash of its expression. A prefix alone can be cut short and shared by two columns or two kinds of check. The column is new when the plan also adds it.
 */
function variantRequiredCheckOf(
  issue: SchemaDiffIssue,
  ctx: StrategyContext,
): VariantRequiredCheck | undefined {
  if (issueOutcome(issue) !== 'not-found') return undefined;
  const node = issueNode(issue);
  if (node === undefined || node.nodeKind !== RelationalSchemaNodeKind.check) return undefined;
  const check = blindCast<
    SqlCheckConstraintIR,
    'a not-found check issue always carries the expected check node'
  >(issue.expected);
  const ddlSchemaName = issueSchemaName(issue);
  const tableName = issueTableName(issue);
  if (check.prefix === undefined || ddlSchemaName === undefined || tableName === undefined) {
    return undefined;
  }
  const namespaceId = namespaceIdForDdlSchema(ctx, ddlSchemaName);
  const table = tableAt(ctx.toContract.storage, namespaceId, tableName);
  const matches = Object.keys(table?.columns ?? {}).flatMap((column) => {
    const required = variantRequiredColumn(ctx.toContract, namespaceId, tableName, column);
    if (required === undefined) return [];
    const derived = postgresRenderCheckExpressions({
      tableName,
      columnName: column,
      many: false,
      memberValues: undefined,
      valueObject: undefined,
      requiredInVariants: required.rows,
    }).map(({ kind, expression }) =>
      formatWireName(
        composeCheckWirePrefix(tableName, column, kind),
        computeCheckContentHash(expression),
      ),
    );
    return derived.includes(check.name) ? [{ column, required }] : [];
  });
  const [match] = matches;
  if (match === undefined || matches.length > 1) return undefined;
  const { column, required } = match;
  const columnIsNew = ctx.allIssues.some(
    (other) =>
      issueOutcome(other) === 'not-found' &&
      issueSchemaName(other) === ddlSchemaName &&
      issueTableName(other) === tableName &&
      issueColumnName(other) === column &&
      issueNode(other)?.nodeKind === RelationalSchemaNodeKind.column,
  );
  return {
    issue,
    schemaName: emissionSchemaName(ctx, ddlSchemaName),
    namespaceId,
    tableName,
    check,
    required,
    requiredColumn: {
      column,
      variants: required.rows,
      ...(columnIsNew ? { newColumn: true as const } : {}),
    },
  };
}

/** Each variant whose field a `--backfill` statement names, of the variants a check requires its column for, with the statement. */
function backfilledVariantFields(
  ctx: StrategyContext,
  check: VariantRequiredCheck,
): readonly { readonly value: string; readonly named: StatementColumn }[] {
  return check.required.fields.flatMap(({ value, field }) => {
    const named = ctx.statementColumns.backfill.find(
      (statement) =>
        statement.namespaceId === check.namespaceId &&
        statement.table === check.tableName &&
        statement.column === check.requiredColumn.column &&
        statement.field.namespaceId === field.namespaceId &&
        statement.field.model === field.model &&
        statement.field.field === field.field,
    );
    return named === undefined ? [] : [{ value, named }];
  });
}

function addVariantRequiredCheck(check: VariantRequiredCheck): AddCheckConstraintCall {
  return new AddCheckConstraintCall(
    check.schemaName,
    check.tableName,
    check.check.name,
    check.check.expression,
    check.requiredColumn,
  );
}

/**
 * Handles the derived check that requires a column in the rows of variants, when a `--backfill` statement names the field of one of them, in a plan that may include `data` operations: for each named field, a fill of the column in its own variant's rows only, whose value the user supplies, then the check. The calls are not a recipe, so a change of the column's type runs before the fills, and the check runs after them with the other checks. A variant whose field no statement names keeps its rows, so the check's precheck still stops on them and names that field. Every other such check is left to `variantRequiredCheckCallStrategy`.
 */
export const variantRequiredBackfillCallStrategy: CallMigrationStrategy = (issues, ctx) => {
  if (!ctx.policy.allowedOperationClasses.includes('data')) return { kind: 'no_match' };

  const matched: SchemaDiffIssue[] = [];
  const calls: PostgresOpFactoryCall[] = [];

  for (const issue of issues) {
    const check = variantRequiredCheckOf(issue, ctx);
    if (check === undefined) continue;
    const named = backfilledVariantFields(ctx, check);
    if (named.length === 0) continue;
    const { column, variants } = check.requiredColumn;
    matched.push(issue);
    calls.push(
      ...named.map(
        ({ value, named: statement }) =>
          new FillVariantColumnCall(
            check.schemaName,
            check.tableName,
            column,
            { ...variants, values: [value] },
            new UnfilledValue(`${statement.text}:value`),
          ),
      ),
      addVariantRequiredCheck(check),
    );
  }

  if (matched.length === 0) return { kind: 'no_match' };
  return {
    kind: 'match',
    issues: issues.filter((i) => !matched.includes(i)),
    calls,
  };
};

/**
 * Handles the derived check that requires a column in the rows of variants sharing their base's table (ADR 309) as `SET NOT NULL` is handled: its precheck finds the rows of those variants that hold NULL in the column, and when there are any the apply stops before changing anything, counts them and names the variant's field.
 */
export const variantRequiredCheckCallStrategy: CallMigrationStrategy = (issues, ctx) => {
  const matched: SchemaDiffIssue[] = [];
  const calls: PostgresOpFactoryCall[] = [];

  for (const issue of issues) {
    const check = variantRequiredCheckOf(issue, ctx);
    if (check === undefined) continue;
    matched.push(issue);
    calls.push(addVariantRequiredCheck(check));
  }

  if (matched.length === 0) return { kind: 'no_match' };
  return { kind: 'match', issues: issues.filter((i) => !matched.includes(i)), calls };
};

/**
 * Dispatches codec-typed storage types through their codec's
 * `planTypeOperations` hook (the authoritative source for codec-driven DDL
 * such as custom type creation). Codec extension/type ops are not modeled as
 * diff nodes — this strategy drives entirely off `ctx.toContract.storage.types`
 * + codec hooks, consuming nothing from the node issue list (there is no
 * node-vocabulary equivalent of `type_missing` / `enum_values_changed`).
 */
export const storageTypePlanCallStrategy: CallMigrationStrategy = (issues, ctx) => {
  const storageTypes = ctx.toContract.storage.types ?? {};
  if (Object.keys(storageTypes).length === 0) return { kind: 'no_match' };

  const calls: PostgresOpFactoryCall[] = [];

  for (const [typeName, typeInstance] of Object.entries(storageTypes).sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const codecInstance = blindCast<
      StorageTypeInstance,
      'Postgres storage type registry values are StorageTypeInstance entries'
    >(typeInstance);
    const hook = ctx.codecHooks.get(codecInstance.codecId);
    if (!hook?.planTypeOperations) continue;
    const planResult = hook.planTypeOperations({
      typeName,
      typeInstance: codecInstance,
      contract: ctx.toContract,
      schema: ctx.schema,
      schemaName: ctx.schemaName,
      policy: ctx.policy,
    });
    if (!planResult) continue;
    for (const op of planResult.operations) {
      calls.push(
        new RawSqlCall(
          blindCast<
            SqlMigrationPlanOperation<PostgresPlanTargetDetails>,
            'codec type operation target details are rewritten to Postgres type target details'
          >({
            ...op,
            target: {
              id: op.target.id,
              details: buildTargetDetails('type', typeName, ctx.schemaName),
            },
          }),
        ),
      );
    }
  }

  if (calls.length === 0) return { kind: 'no_match' };
  return { kind: 'match', issues, calls };
};

/**
 * Handles `not-found` column issues for NOT NULL columns without a contract
 * default. Replaces the legacy `buildAddColumnItem` non-default branches.
 *
 * Two shapes:
 *  - Shared-temp-default safe: emit a single atomic composite op (add
 *    nullable → backfill identity value → `SET NOT NULL` → `DROP DEFAULT`).
 *    The temp-default value is resolved from the column node's `codecRef`
 *    (`resolveColumnTemporaryDefault`, wrapping `resolveIdentityValue`).
 *  - Empty-table guarded, for a column in a key, or whose values come from a value set, which
 *    no one value stands in for: emit a hand-built op with a `tableIsEmptyCheck`
 *    precheck so the failure message is "table is not empty" rather than the
 *    raw PG NOT NULL violation.
 *
 * "Normal" not-found column cases (nullable or has a contract default) are
 * left for `mapNodeIssueToCall`'s default `AddColumnCall` emission.
 */
export const notNullAddColumnCallStrategy: CallMigrationStrategy = (issues, ctx) => {
  const matched: SchemaDiffIssue[] = [];
  const calls: PostgresOpFactoryCall[] = [];

  for (const issue of issues) {
    if (issueOutcome(issue) !== 'not-found') continue;
    const node = issueNode(issue);
    if (node === undefined || node.nodeKind !== RelationalSchemaNodeKind.column) continue;
    const expected = blindCast<
      SqlColumnIR,
      'a not-found column issue always carries the expected column node'
    >(issue.expected);
    if (expected.nullable !== false || expected.resolvedDefault !== undefined) continue;

    const ddlSchemaName = issueSchemaName(issue);
    const tableName = issueTableName(issue);
    if (ddlSchemaName === undefined || tableName === undefined) continue;

    const namespaceId = namespaceIdForDdlSchema(ctx, ddlSchemaName);
    const schemaName = namespaceId === UNBOUND_NAMESPACE_ID ? UNBOUND_NAMESPACE_ID : ddlSchemaName;
    const contractTable = tableAt(ctx.toContract.storage, namespaceId, tableName);
    const column = contractTable?.columns[expected.name];
    if (!contractTable || !column) continue;

    if (ctx.schema.tables[tableName] === undefined) continue;

    const temporaryDefault = resolveColumnTemporaryDefault(expected, ctx.codecHooks, ctx.types);
    const canUseSharedTempDefault =
      temporaryDefault !== null && columnTakesTemporaryValue(contractTable, expected.name);

    matched.push(issue);

    const ddl = renderColumnDdl(expected.name, expected);
    calls.push(
      canUseSharedTempDefault && temporaryDefault !== null
        ? new AddColumnWithTemporaryDefaultCall(
            schemaName,
            tableName,
            ddl.name,
            ddl.type,
            temporaryDefault,
            ctx.dataTypes,
          )
        : new AddRequiredColumnToEmptyTableCall(
            schemaName,
            tableName,
            ddl.name,
            ddl.type,
            ctx.dataTypes,
          ),
    );
  }

  if (matched.length === 0) return { kind: 'no_match' };
  return {
    kind: 'match',
    issues: issues.filter((i) => !matched.includes(i)),
    calls,
  };
};

/**
 * Ordered list of Postgres planner strategies, shared by `migration plan`
 * and `db update` / `db init`. The issue planner runs each strategy in
 * order, letting it consume any issues it handles, and routes whatever's
 * left through `mapNodeIssueToCall`.
 *
 * The strategies that write a placeholder (`notNullBackfillCallStrategy`,
 * `typeChangeCallStrategy`, `nullableTighteningCallStrategy`,
 * `variantRequiredBackfillCallStrategy`) act only on a
 * field a `--backfill` or `--convert` statement names, and only when the
 * policy allows `data` (`migration plan`). Every other required field added to
 * an existing table gets the temporary default of
 * `notNullAddColumnCallStrategy`, and every other change the direct DDL of
 * `mapNodeIssueToCall`, under either command.
 *
 * Codec-typed storage type entries are dispatched through
 * `storageTypePlanCallStrategy`.
 */
export const postgresPlannerStrategies: readonly CallMigrationStrategy[] = [
  notNullBackfillCallStrategy,
  typeChangeCallStrategy,
  nullableTighteningCallStrategy,
  variantRequiredBackfillCallStrategy,
  variantRequiredCheckCallStrategy,
  storageTypePlanCallStrategy,
  notNullAddColumnCallStrategy,
  primaryKeyChangeStrategy,
];
