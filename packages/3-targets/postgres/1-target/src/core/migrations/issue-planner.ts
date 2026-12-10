/**
 * Postgres migration issue planner.
 *
 * Takes node-typed schema-diff issues (from the one differ — see
 * `buildPostgresPlanDiff` in `diff-database-schema.ts`) and emits migration
 * IR (`PostgresOpFactoryCall[]`). Strategies consume issues they recognize
 * and produce specialized call sequences (e.g. NOT NULL backfill →
 * addColumn(nullable) + dataTransform + setNotNull); remaining issues flow
 * through `mapNodeIssueToCall` for the default case.
 *
 * Structural op-render (column type/default DDL) resolves the column node's
 * `codecRef` against the codec hooks the caller holds (`column-ddl-
 * rendering.ts`) — never re-derived from the contract. The retained
 * subsystems (codec type-operations, the NOT-NULL temp-default deferred DDL,
 * control-policy disposition) still read the contract via the strategy
 * context, per the slice's scope.
 */

import type { Contract } from '@internal/contract/types';
import type {
  CodecControlHooks,
  FieldStatementColumns,
  MigrationOperationPolicy,
  SqlPlannerConflict,
  SqlPlannerConflictLocation,
} from '@internal/family-sql/control';
import type { DataType, TypeLookups } from '@internal/framework-components/codec';
import type { TargetBoundComponentDescriptor } from '@internal/framework-components/components';
import type { DiffableNode, SchemaDiffIssue } from '@internal/framework-components/control';
import { issueOutcome, orderIssuesByDependencies } from '@internal/framework-components/control';
import { UNBOUND_NAMESPACE_ID } from '@internal/framework-components/ir';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { DdlTableConstraint } from '@internal/sql-relational-core/ast';
import * as contractFree from '@internal/sql-relational-core/contract-free';
import {
  type PrimaryKey,
  RelationalSchemaNodeKind,
  type SqlCheckConstraintIR,
  type SqlColumnDefaultIR,
  type SqlColumnIR,
  type SqlForeignKeyIR,
  type SqlIndexIR,
  SqlSchemaIR,
  type SqlSchemaIRNode,
  type SqlUniqueIR,
  sqlColumnTypesEqual,
} from '@internal/sql-schema-ir/types';
import { invariant } from '@internal/utils/assertions';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import type { Result } from '@internal/utils/result';
import { notOk, ok } from '@internal/utils/result';
import {
  defaultForeignKeyName,
  defaultPrimaryKeyName,
  defaultUniqueName,
} from '../default-constraint-names';
import { DEFAULT_NAMESPACE_ID } from '../namespace-ids';
import type { PostgresDatabaseSchemaNode } from '../schema-ir/postgres-database-schema-node';
import {
  knownExtensionLocation,
  offSearchPathText,
  PostgresExtensionSchemaNode,
  searchPathFix,
} from '../schema-ir/postgres-extension-schema-node';
import type { PostgresNamespaceSchemaNode } from '../schema-ir/postgres-namespace-schema-node';
import type { PostgresNativeEnumSchemaNode } from '../schema-ir/postgres-native-enum-schema-node';
import type { PostgresTableSchemaNode } from '../schema-ir/postgres-table-schema-node';
import { PostgresSchemaNodeKind } from '../schema-ir/schema-node-kinds';
import { hasAutoincrementDefault } from './autoincrement-widths';
import {
  buildSetDefaultColumn,
  renderColumnAlterType,
  renderColumnDdl,
} from './column-ddl-rendering';
import { resolveNamespaceIdForDdlSchema } from './control-policy';
import {
  AddCheckConstraintCall,
  AddColumnCall,
  AddForeignKeyCall,
  AddNativeEnumValueCall,
  AddPrimaryKeyCall,
  AddUniqueCall,
  AlterColumnTypeCall,
  CreateExtensionCall,
  CreateIndexCall,
  CreateNativeEnumTypeCall,
  CreateSchemaCall,
  CreateTableCall,
  columnNameOfCall,
  DisableRowLevelSecurityCall,
  DropCheckConstraintCall,
  DropColumnCall,
  DropConstraintCall,
  DropDefaultCall,
  DropExtensionCall,
  DropIndexCall,
  DropNativeEnumTypeCall,
  DropNotNullCall,
  DropTableCall,
  EnableRowLevelSecurityCall,
  type PostgresOpFactoryCall,
  RenameConstraintCall,
  SetDefaultCall,
  SetExtensionSchemaCall,
  SetNotNullCall,
} from './op-factory-call';
import type { ForeignKeySpec } from './operations/shared';
import { stackDataTypes } from './planner-sql-checks';
import {
  type CallMigrationStrategy,
  postgresPlannerStrategies,
  type StrategyContext,
} from './planner-strategies';
import { liveColumnWidensSafely } from './safe-widenings';

export type { CallMigrationStrategy, StrategyContext };

// ============================================================================
// Conflict helpers
// ============================================================================

function issueConflict(
  kind: SqlPlannerConflict['kind'],
  summary: string,
  location?: SqlPlannerConflict['location'],
): SqlPlannerConflict {
  return {
    kind,
    summary,
    why: 'Use `migration new` to author a custom migration for this change.',
    ...(location ? { location } : {}),
  };
}

export interface IssuePlannerValue {
  readonly calls: readonly PostgresOpFactoryCall[];
}

/**
 * Classifies calls into dependency order categories for correct DDL sequencing.
 */
type CallCategory =
  | 'dep'
  | 'drop'
  | 'dropType'
  | 'table'
  | 'dropSchema'
  | 'rlsEnable'
  | 'rlsPolicy'
  | 'column'
  | 'alter'
  | 'primaryKey'
  | 'unique'
  | 'index'
  | 'foreignKey';

/**
 * Classifies calls into DDL sequencing buckets. The order matches the
 * legacy walk-schema planner's emission order so `db init` and `db update`
 * produce byte-identical plans for the shared shape (deps → drops → tables
 * → columns → alters → PKs → uniques → indexes → FKs).
 *
 * `dropType` (DROP TYPE for a managed native enum) is its own bucket, ordered
 * after the general drop bucket: a type can only be dropped once every table
 * whose column uses it is gone. A column→enum edge would make this precise,
 * but `coalesceSubtreeIssues` removes the column issue under a whole-table
 * drop, so the edge never reaches the graph; the coarse bucket stands in until
 * that edge lands (the coordinate work is a later slice).
 */
function classifyCall(call: PostgresOpFactoryCall): CallCategory {
  switch (call.factoryName) {
    case 'createExtension':
    case 'setExtensionSchema':
    case 'createSchema':
    case 'createNativeEnumType':
    case 'addNativeEnumValue':
      return 'dep';
    case 'dropNativeEnumType':
    case 'dropExtension':
      return 'dropType';
    case 'dropTable':
    case 'dropColumn':
    case 'dropConstraint':
    case 'dropCheckConstraint':
    case 'dropIndex':
    case 'dropDefault':
      return 'drop';
    case 'addCheckConstraint':
    case 'renameConstraint':
      return 'unique'; // after uniques, before indexes
    case 'createTable':
    case 'renameTable':
    case 'setTableSchema':
    case 'renameSchema':
      return 'table';
    case 'dropSchema':
      return 'dropSchema';
    case 'enableRowLevelSecurity':
    case 'disableRowLevelSecurity':
      return 'rlsEnable';
    case 'createRlsPolicy':
      return 'rlsPolicy';
    case 'dropRlsPolicy':
      return 'drop';
    case 'addColumn':
    case 'renameColumn':
      return 'column';
    case 'replaceStoredValue':
    case 'removeStoredValue':
    case 'renameStoredKey':
    case 'removeStoredKey':
    case 'fillStoredKey':
    case 'deleteRows':
    case 'alterColumnType':
    case 'setNotNull':
    case 'dropNotNull':
    case 'setDefault':
      return 'alter';
    case 'addPrimaryKey':
      return 'primaryKey';
    case 'addUnique':
      return 'unique';
    case 'createIndex':
    case 'renameIndex':
      return 'index';
    case 'addForeignKey':
      return 'foreignKey';
    case 'rawSql': {
      // Type ops lifted through `RawSqlCall` by `storageTypePlanCallStrategy`
      // to preserve the codec-emitted label and precheck/postcheck.
      // Classification falls back to inspecting the underlying op's target
      // details (`objectType: 'type'`).
      const op = blindCast<
        { op?: { target?: { details?: { objectType?: string } } } },
        'RawSqlCall exposes op details used only for sequencing type operations'
      >(call).op;
      const objectType = op?.target?.details?.objectType;
      if (objectType === 'type') return 'dep';
      return 'alter';
    }
    default:
      return 'alter';
  }
}

// When no policy is explicitly supplied (test-only path; production callers
// always pass one), allow every class so strategies that gate on
// `'data'` (data-safe placeholders) still fire — the test is treated as
// trusted. Filtering of actual emitted calls only runs when a policy was
// explicitly provided (see `policyProvided` below).
const DEFAULT_POLICY: MigrationOperationPolicy = {
  allowedOperationClasses: ['additive', 'widening', 'destructive', 'data'],
};

function emptySchemaIR(): SqlSchemaIR {
  return new SqlSchemaIR({ tables: {} });
}

/**
 * Foreign key drops run first, then primary key and unique constraint drops, then the rest. A constraint never needs another object dropped before it, and a column or table drop takes its constraints with it, so this order is always valid.
 */
function dropRank(call: PostgresOpFactoryCall): number {
  if (call.factoryName !== 'dropConstraint') return 2;
  return call.kind === 'foreignKey' ? 0 : 1;
}

/**
 * Schemas come first, then extensions, then the other dependencies such as enum types: an extension may be installed into a schema the same plan creates.
 */
function depRank(call: PostgresOpFactoryCall): number {
  switch (call.factoryName) {
    case 'createSchema':
      return 0;
    case 'createExtension':
    case 'setExtensionSchema':
      return 1;
    default:
      return 2;
  }
}

function conflictKindForCall(call: PostgresOpFactoryCall): SqlPlannerConflict['kind'] {
  switch (call.factoryName) {
    case 'alterColumnType':
      return 'typeMismatch';
    case 'setNotNull':
    case 'dropNotNull':
      return 'nullabilityConflict';
    case 'addForeignKey':
    case 'dropConstraint':
      return 'foreignKeyConflict';
    case 'createIndex':
    case 'renameIndex':
    case 'dropIndex':
      return 'indexIncompatible';
    case 'createRlsPolicy':
    case 'dropRlsPolicy':
    case 'renameRlsPolicy':
      return 'rlsPolicyIncompatible';
    default:
      return 'missingButNonAdditive';
  }
}

function locationForCall(call: PostgresOpFactoryCall): SqlPlannerConflict['location'] | undefined {
  // Most Postgres call classes expose `tableName`/`columnName`/`indexName`/
  // `constraintName` as readonly fields. We avoid `toOp()` here because a
  // `DataTransformCall` intentionally throws from `toOp`.
  const anyCall = blindCast<
    {
      tableName?: string;
      indexName?: string;
      newIndexName?: string;
      constraintName?: string;
      newConstraintName?: string;
      typeName?: string;
      policyName?: string;
      newPolicyName?: string;
      policy?: { readonly name?: string };
    },
    'Postgres migration call classes expose location-bearing readonly properties without a shared interface'
  >(call);
  const location: {
    entityKind?: string;
    entityName?: string;
    column?: string;
    index?: string;
    constraint?: string;
    rlsPolicy?: string;
  } = {};
  if (anyCall.tableName) {
    location.entityKind = 'table';
    location.entityName = anyCall.tableName;
  } else if (anyCall.typeName) {
    location.entityKind = 'native_enum';
    location.entityName = anyCall.typeName;
  }
  const columnName = columnNameOfCall(call);
  if (columnName) location.column = columnName;
  // A rename call carries old/new index names; the new name is the index's
  // contract-side identity, so it is the conflict location.
  if (anyCall.indexName) location.index = anyCall.indexName;
  else if (anyCall.newIndexName) location.index = anyCall.newIndexName;
  // Same convention as indexes and policies: a rename call's NEW name is the
  // constraint's contract-side identity.
  if (anyCall.constraintName) location.constraint = anyCall.constraintName;
  else if (anyCall.newConstraintName) location.constraint = anyCall.newConstraintName;
  // Same convention as indexes: a rename call's NEW name is the policy's
  // contract-side identity.
  if (anyCall.policyName) location.rlsPolicy = anyCall.policyName;
  else if (anyCall.policy?.name) location.rlsPolicy = anyCall.policy.name;
  else if (anyCall.newPolicyName) location.rlsPolicy = anyCall.newPolicyName;
  return Object.keys(location).length > 0
    ? blindCast<
        SqlPlannerConflictLocation,
        'non-empty conflict location has at least one valid discriminating property'
      >(location)
    : undefined;
}

export function conflictForDisallowedCall(
  call: PostgresOpFactoryCall,
  allowed: readonly string[],
): SqlPlannerConflict {
  const summary = `Operation "${call.label}" requires class "${call.operationClass}", but policy allows only: ${allowed.join(', ')}`;
  const location = locationForCall(call);
  return {
    kind: conflictKindForCall(call),
    summary,
    why: 'Use `migration new` to author a custom migration for this change.',
    refusedOperationClass: call.operationClass,
    ...(location ? { location } : {}),
  };
}

// ============================================================================
// Node-based issue planner
// ============================================================================
//
// Consumes node-typed `SchemaDiffIssue`s (from the one differ —
// `buildPostgresPlanDiff`) and reads the diff node each issue carries
// (`issue.expected` / `issue.actual`). Column DDL (type/default SQL) resolves
// from the column node's `codecRef` against the codec hooks the caller holds
// (`column-ddl-rendering.ts`), never the contract. The retained subsystems —
// codec type-operations, field-lifecycle hooks, the NOT-NULL temp-default
// deferred DDL, control-policy disposition — keep the contract via the
// strategy context, per the slice's scope.

/** The diff node an issue concerns — expected when present, else the actual (extra) node. */
export function issueNode(issue: SchemaDiffIssue): SqlSchemaIRNode | undefined {
  const node = issue.expected ?? issue.actual;
  if (node === undefined) return undefined;
  return blindCast<
    SqlSchemaIRNode,
    'every node in a Postgres schema diff tree is a SqlSchemaIRNode; nodeKind is its required discriminant'
  >(node);
}

/** DDL schema segment of a table-or-descendant issue path: `[database, ddlSchema, table, …]`. */
export function issueSchemaName(issue: SchemaDiffIssue): string | undefined {
  return issue.path[1];
}

/** Table segment of a table-or-descendant issue path: `[database, ddlSchema, table, …]`. */
export function issueTableName(issue: SchemaDiffIssue): string | undefined {
  return issue.path[2];
}

/** Column name embedded in a column/default issue path segment (`column:<name>`). */
export function issueColumnName(issue: SchemaDiffIssue): string | undefined {
  const segment = issue.path[3];
  if (segment === undefined || !segment.startsWith('column:')) return undefined;
  return segment.slice('column:'.length);
}

/**
 * The DDL schema name to use when EMITTING an op against `ddlSchemaName` (the
 * diff tree's resolved physical schema, `issueSchemaName(issue)`). The
 * unbound namespace's diff-tree identity resolves to `public` (a concrete
 * physical default the differ needs in order to compare its tree against
 * introspection — `resolveDdlSchemaForNamespaceStorage`), but DDL EMISSION
 * must stay unqualified so the live connection's `search_path` resolves it
 * at runtime (`boundSchema`). Recovers the logical namespace id via the
 * contract and substitutes the unbound sentinel back in when it resolves
 * there; every other namespace's `ddlSchemaName` already agrees between the
 * two resolution paths, so it passes through unchanged. A schema the contract
 * does not declare, such as one the origin contract had, stays qualified.
 */
export function emissionSchemaName(ctx: StrategyContext, ddlSchemaName: string): string {
  const namespaceId = resolveNamespaceIdForDdlSchema(ctx.toContract, ddlSchemaName);
  return namespaceId === UNBOUND_NAMESPACE_ID &&
    ddlSchemaName === DEFAULT_NAMESPACE_ID &&
    Object.hasOwn(ctx.toContract.storage.namespaces, UNBOUND_NAMESPACE_ID)
    ? UNBOUND_NAMESPACE_ID
    : ddlSchemaName;
}

// ----------------------------------------------------------------------------
// Subtree coalescing (the planner's responsibility per the differ's contract)
// ----------------------------------------------------------------------------

/**
 * The generic differ is total: a missing/extra table (or column) emits an
 * issue for itself AND for every node in its subtree. `CreateTable`/`DropTable`
 * and `AddColumn`/`DropColumn` already account for the whole subtree, so the
 * nested issues are redundant — coalescing drops any issue whose path is a
 * strict descendant of a `not-found`/`not-expected` issue's path. Run over the
 * relational subset ONLY (policy issues and synthesized namespace issues are
 * handled on their own paths, never coalesced against tables).
 */
export function coalesceSubtreeIssues<TNode extends DiffableNode = DiffableNode>(
  issues: readonly SchemaDiffIssue<TNode>[],
): readonly SchemaDiffIssue<TNode>[] {
  const collapsingPaths = issues
    .filter((issue) => issueOutcome(issue) !== 'not-equal')
    .map((issue) => issue.path);
  if (collapsingPaths.length === 0) return issues;
  const isCollapsed = (issue: SchemaDiffIssue<TNode>) =>
    collapsingPaths.some((ancestor) => isStrictDescendantPath(issue.path, ancestor));
  const collapsed = issues.filter(isCollapsed);
  const kept = issues.filter((issue) => !isCollapsed(issue));
  const inherited = new Map(kept.map((issue) => [issue, subtreeDependencies(issue, collapsed)]));
  const dependsOnTarget = (from: SchemaDiffIssue<TNode>, to: SchemaDiffIssue<TNode>) =>
    (inherited.get(from) ?? []).some((path) => samePath(path, to.path));
  return kept.map((issue) => {
    const extra = (inherited.get(issue) ?? []).filter(
      (path) => !kept.some((other) => samePath(other.path, path) && dependsOnTarget(other, issue)),
    );
    return extra.length === 0
      ? issue
      : { ...issue, dependsOn: [...(issue.dependsOn ?? []), ...extra] };
  });
}

/**
 * The dependencies a dropped issue's collapsed subtree has outside the subtree, such as the tables
 * its foreign keys name, so a whole-table drop runs before the drop of a table it references. Two
 * dropped tables that reference each other keep neither edge.
 */
function subtreeDependencies<TNode extends DiffableNode>(
  issue: SchemaDiffIssue<TNode>,
  collapsed: readonly SchemaDiffIssue<TNode>[],
): readonly (readonly string[])[] {
  if (issueOutcome(issue) !== 'not-expected') return [];
  return collapsed
    .filter((descendant) => isStrictDescendantPath(descendant.path, issue.path))
    .flatMap((descendant) => descendant.dependsOn ?? [])
    .filter((path) => !isStrictDescendantPath(path, issue.path) && !samePath(path, issue.path));
}

function samePath(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((segment, index) => segment === right[index]);
}

function isStrictDescendantPath(path: readonly string[], ancestor: readonly string[]): boolean {
  if (path.length <= ancestor.length) return false;
  for (let i = 0; i < ancestor.length; i += 1) {
    if (path[i] !== ancestor[i]) return false;
  }
  return true;
}

// ----------------------------------------------------------------------------
// Node → call construction
// ----------------------------------------------------------------------------

export function fkSpecFromNode(fk: SqlForeignKeyIR, tableName: string): ForeignKeySpec {
  const name = fk.name ?? defaultForeignKeyName(tableName, fk.columns);
  return {
    name,
    columns: [...fk.columns],
    references: {
      // The raw target namespace coordinate, matching the retired coordinate
      // path's `references.schema: fk.target.namespaceId` (the FK node stamps
      // it verbatim). The op renderer qualifies the REFERENCES clause from it.
      schema: fk.referencedSchema ?? '',
      table: fk.referencedTable,
      columns: [...fk.referencedColumns],
    },
    ...ifDefined('onDelete', fk.onDelete),
    ...ifDefined('onUpdate', fk.onUpdate),
  };
}

/**
 * Builds the `CreateTable` + child `CreateIndex` / `AddForeignKey` / `AddUnique`
 * calls for a newly-expected table, reading only the table node's children. The
 * PK and every declared CHECK go inline as table constraints; indexes
 * (declared + FK-backing, already merged and ordered at derivation) and the
 * FK / unique constraints are separate calls (re-bucketed downstream). Every
 * column's DDL is resolved from its `codecRef` via `renderColumnDdl`.
 */
function buildCreateTableCallsFromNode(
  schemaName: string,
  ddlSchemaName: string,
  table: PostgresTableSchemaNode,
): PostgresOpFactoryCall[] {
  const ddlColumns = Object.values(table.columns).map((c) => renderColumnDdl(c.name, c));
  const primaryKeyConstraints: DdlTableConstraint[] = table.primaryKey
    ? [
        contractFree.primaryKey([...table.primaryKey.columns], {
          ...ifDefined('name', table.primaryKey.name),
        }),
      ]
    : [];
  const declaredChecks: DdlTableConstraint[] = (table.checks ?? []).map((c) =>
    contractFree.checkExpression(c.name, c.expression),
  );
  const allTableConstraints = [...primaryKeyConstraints, ...declaredChecks];
  const calls: PostgresOpFactoryCall[] = [
    new CreateTableCall(
      schemaName,
      table.name,
      ddlColumns,
      allTableConstraints.length > 0 ? allTableConstraints : undefined,
    ),
  ];
  for (const index of table.indexes) {
    calls.push(createIndexCallFromNode(index, schemaName, table.name));
  }
  for (const fk of table.foreignKeys) {
    calls.push(new AddForeignKeyCall(schemaName, table.name, fkSpecFromNode(fk, table.name)));
  }
  for (const unique of table.uniques) {
    const constraintName = unique.name ?? defaultUniqueName(table.name, unique.columns);
    calls.push(new AddUniqueCall(schemaName, table.name, constraintName, [...unique.columns]));
  }
  // Driven by the contract's `rls` entry: a newly-created table that is RLS-controlled enables RLS
  // as part of its creation bundle. The policy set never decides this. The
  // resolved schema (not the emission sentinel) binds into the op's
  // relrowsecurity checks.
  if (table.rlsEnabled) {
    calls.push(new EnableRowLevelSecurityCall(ddlSchemaName, table.name));
  }
  return calls;
}

function nodeConflict(kind: SqlPlannerConflict['kind'], message: string): SqlPlannerConflict {
  return issueConflict(kind, message);
}

/**
 * True when `actualMembers` (the live database's ordered members) is a
 * strict, order-preserving prefix of `expectedMembers` (the contract's) —
 * the database already carries every contract member, in declaration
 * order, and the contract declares at least one member the database still
 * lacks. Any other relationship — a renamed value, a removed value, a
 * reordering, or the database holding members the contract lacks — is not
 * a suffix append.
 */
function isNativeEnumSuffixAppend(
  actualMembers: readonly string[],
  expectedMembers: readonly string[],
): boolean {
  if (actualMembers.length >= expectedMembers.length) return false;
  return actualMembers.every((member, index) => member === expectedMembers[index]);
}

/** Operator-worded refusal for a native-enum member change beyond a suffix append (design ruling — tests match this verbatim). */
function nativeEnumMemberChangeRefusal(options: {
  readonly ddlSchemaName: string;
  readonly typeName: string;
  readonly expectedMembers: readonly string[];
  readonly actualMembers: readonly string[];
}): string {
  return (
    `Native enum type "${options.ddlSchemaName}"."${options.typeName}" changed beyond appending new values ` +
    `(contract declares [${options.expectedMembers.join(', ')}], database has [${options.actualMembers.join(', ')}]). ` +
    "Prisma 8 does not modify a native enum's existing values (rename, removal, reorder) — " +
    'see https://pris.ly/d/postgres-native-enums. Author the change manually with `migration new`.'
  );
}

/**
 * Managed native-enum issue -> op lowering. A missing declared type creates
 * it; an unclaimed live type drops it (ownership-scoped upstream by
 * `retainUnownedExtras`, and the `widening` drop gated by the operation-class
 * policy); a paired member-value mismatch lowers to one `ALTER TYPE ... ADD
 * VALUE` per appended member when the database's members are a strict,
 * order-preserving prefix of the contract's — any other change (rename,
 * removal, reorder, or the database holding members the contract lacks) is
 * refused with a NAMED diagnostic, never a silent no-op and never a
 * drop-and-recreate.
 */
function mapExtensionNodeIssue(
  issue: SchemaDiffIssue,
): Result<readonly PostgresOpFactoryCall[], SqlPlannerConflict> {
  const asNode = (node: DiffableNode | undefined) =>
    node === undefined
      ? undefined
      : blindCast<SqlSchemaIRNode, 'every Postgres diff-tree node is a SqlSchemaIRNode'>(node);
  const expected = asNode(issue.expected);
  const actual = asNode(issue.actual);
  if (expected !== undefined) {
    PostgresExtensionSchemaNode.assert(expected);
    const expectedLocation = knownExtensionLocation(expected.location);
    if (actual === undefined) {
      return ok([
        new CreateExtensionCall(
          expectedLocation.kind === 'searchPath' ? undefined : expectedLocation.schemaName,
          expected.name,
        ),
      ]);
    }
    PostgresExtensionSchemaNode.assert(actual);
    const actualLocation = knownExtensionLocation(actual.location);
    if (expectedLocation.kind === 'searchPath') {
      invariant(
        actualLocation.kind === 'installed',
        'an extension left to the search path differs only from an installed extension',
      );
      return notOk({
        kind: 'unsupportedOperation',
        summary: `Extension "${actual.name}" ${offSearchPathText(actualLocation)}. The contract declares it in the unbound namespace, so the planner does not move it.`,
        why: searchPathFix(actualLocation),
      });
    }
    return ok([new SetExtensionSchemaCall(expected.name, expectedLocation.schemaName)]);
  }
  invariant(actual !== undefined, 'an extension issue carries a node on one side');
  PostgresExtensionSchemaNode.assert(actual);
  const actualLocation = knownExtensionLocation(actual.location);
  return ok([
    new DropExtensionCall(
      actualLocation.kind === 'searchPath' ? undefined : actualLocation.schemaName,
      actual.name,
    ),
  ]);
}

function mapNativeEnumNodeIssue(
  issue: SchemaDiffIssue,
  ctx: StrategyContext,
): Result<readonly PostgresOpFactoryCall[], SqlPlannerConflict> {
  const ddlSchemaName = issueSchemaName(issue);
  if (ddlSchemaName === undefined) {
    return notOk(
      nodeConflict(
        'unsupportedOperation',
        `Enum issue has no schema in its path: ${issue.path.join('/')}`,
      ),
    );
  }
  const schemaName = emissionSchemaName(ctx, ddlSchemaName);
  if (issueOutcome(issue) === 'not-found') {
    const expected = blindCast<
      PostgresNativeEnumSchemaNode,
      'a not-found native-enum issue always carries the expected PostgresNativeEnumSchemaNode'
    >(issue.expected);
    return ok([new CreateNativeEnumTypeCall(schemaName, expected.typeName, expected.members)]);
  }
  if (issueOutcome(issue) === 'not-expected') {
    const actual = blindCast<
      PostgresNativeEnumSchemaNode,
      'a not-expected native-enum issue always carries the actual PostgresNativeEnumSchemaNode'
    >(issue.actual);
    return ok([new DropNativeEnumTypeCall(schemaName, actual.typeName)]);
  }
  const expected = blindCast<
    PostgresNativeEnumSchemaNode,
    'a not-equal native-enum issue carries both sides; the expected node names the type'
  >(issue.expected);
  const actual = blindCast<
    PostgresNativeEnumSchemaNode,
    'a not-equal native-enum issue carries both sides'
  >(issue.actual);
  if (isNativeEnumSuffixAppend(actual.members, expected.members)) {
    const appendedValues = expected.members.slice(actual.members.length);
    return ok(
      appendedValues.map(
        (value) => new AddNativeEnumValueCall(schemaName, expected.typeName, value),
      ),
    );
  }
  return notOk(
    nodeConflict(
      'unsupportedOperation',
      nativeEnumMemberChangeRefusal({
        ddlSchemaName,
        typeName: expected.typeName,
        expectedMembers: expected.members,
        actualMembers: actual.members,
      }),
    ),
  );
}

function mapTableNodeIssue(
  issue: SchemaDiffIssue,
  schemaName: string,
  // The diff tree's RESOLVED physical schema. Enablement ops bind it into
  // their `pg_class`/`pg_namespace` checks (the emission sentinel would
  // never match a live nspname), mirroring the schema the retired
  // policy-half enable resolved via `resolveDdlSchemaForNamespaceStorage`.
  ddlSchemaName: string,
): Result<readonly PostgresOpFactoryCall[], SqlPlannerConflict> {
  if (issueOutcome(issue) === 'not-found') {
    const table = blindCast<
      PostgresTableSchemaNode,
      'a not-found table issue always carries the expected PostgresTableSchemaNode'
    >(issue.expected);
    return ok(buildCreateTableCallsFromNode(schemaName, ddlSchemaName, table));
  }
  if (issueOutcome(issue) === 'not-expected') {
    const table = blindCast<
      PostgresTableSchemaNode,
      'a not-expected table issue always carries the actual PostgresTableSchemaNode'
    >(issue.actual);
    return ok([new DropTableCall(schemaName, table.name)]);
  }
  // A paired table `not-equal` means enablement drift TODAY, because
  // `isEqualTo` compares only name + `rlsEnabled`. Key on the actual
  // expected-vs-actual `rlsEnabled` delta rather than assuming it: emit ENABLE
  // when it flipped on, DISABLE when it flipped off, and fail loud when
  // `rlsEnabled` matches on both sides — that means a second table attribute
  // drifted into `isEqualTo` and this mapper does not yet handle it. The
  // expected side is authoritative (driven by the contract's `rls` entry, never the policy set).
  const expected = blindCast<
    PostgresTableSchemaNode,
    'a not-equal table issue always carries the expected PostgresTableSchemaNode'
  >(issue.expected);
  const actual = blindCast<
    PostgresTableSchemaNode,
    'a not-equal table issue always carries the actual PostgresTableSchemaNode'
  >(issue.actual);
  if (expected.rlsEnabled && !actual.rlsEnabled) {
    return ok([new EnableRowLevelSecurityCall(ddlSchemaName, expected.name)]);
  }
  if (!expected.rlsEnabled && actual.rlsEnabled) {
    return ok([new DisableRowLevelSecurityCall(ddlSchemaName, expected.name)]);
  }
  return notOk(
    nodeConflict(
      'unsupportedOperation',
      `unhandled table-attribute drift on "${expected.name}": table not-equal with no rlsEnabled delta (a second table attribute drifted)`,
    ),
  );
}

function mapColumnNodeIssue(
  issue: SchemaDiffIssue,
  schemaName: string,
  tableName: string,
  dataTypes: readonly DataType[],
): Result<readonly PostgresOpFactoryCall[], SqlPlannerConflict> {
  if (issueOutcome(issue) === 'not-found') {
    const column = blindCast<
      SqlColumnIR,
      'a not-found column issue always carries the expected column node'
    >(issue.expected);
    return ok([
      new AddColumnCall(schemaName, tableName, renderColumnDdl(column.name, column), dataTypes),
    ]);
  }
  if (issueOutcome(issue) === 'not-expected') {
    const column = blindCast<
      SqlColumnIR,
      'a not-expected column issue always carries the actual column node'
    >(issue.actual);
    return ok([new DropColumnCall(schemaName, tableName, column.name)]);
  }
  // not-equal: Postgres alters in place — type drift and/or nullability drift.
  const expected = blindCast<
    SqlColumnIR,
    'a not-equal column issue always carries the expected column node'
  >(issue.expected);
  const actual = blindCast<
    SqlColumnIR,
    'a not-equal column issue always carries the actual column node'
  >(issue.actual);
  const calls: PostgresOpFactoryCall[] = [];
  if (!sqlColumnTypesEqual(expected, actual)) {
    calls.push(
      new AlterColumnTypeCall({
        schemaName,
        tableName,
        columnName: expected.name,
        type: renderColumnAlterType(expected),
        ...(expected.catalogText !== undefined ? { raw: true as const } : {}),
        dataTypes,
        ownsAutoincrementSequence: hasAutoincrementDefault(actual),
        operationClass: liveColumnWidensSafely(expected, actual) ? 'widening' : 'destructive',
      }),
    );
  }
  if (expected.nullable !== actual.nullable) {
    calls.push(
      expected.nullable
        ? new DropNotNullCall(schemaName, tableName, expected.name)
        : new SetNotNullCall(schemaName, tableName, expected.name),
    );
  }
  return ok(calls);
}

function mapColumnDefaultNodeIssue(
  issue: SchemaDiffIssue,
  schemaName: string,
  tableName: string,
  columnName: string,
  types: TypeLookups,
): Result<readonly PostgresOpFactoryCall[], SqlPlannerConflict> {
  if (issueOutcome(issue) === 'not-expected') {
    return ok([new DropDefaultCall(schemaName, tableName, columnName)]);
  }
  // not-found (SET DEFAULT, additive) or not-equal (SET DEFAULT, widening).
  if (issue.expected === undefined) return ok([]);
  const defaultNode = blindCast<
    SqlColumnDefaultIR,
    'a not-found/not-equal column-default issue always carries the expected default node'
  >(issue.expected);
  const column = buildSetDefaultColumn(columnName, defaultNode, types);
  if (column === undefined) return ok([]);
  return ok([
    new SetDefaultCall(
      schemaName,
      tableName,
      column,
      issueOutcome(issue) === 'not-equal' ? 'widening' : 'additive',
    ),
  ]);
}

/** A missing primary key is added. A changed or removed key is planned only by `primaryKeyChangeStrategy`, which also handles the foreign keys that depend on it; one that reaches this mapper is refused. */
function mapPrimaryKeyNodeIssue(
  issue: SchemaDiffIssue,
  schemaName: string,
  tableName: string,
): Result<readonly PostgresOpFactoryCall[], SqlPlannerConflict> {
  if (issueOutcome(issue) !== 'not-found') {
    return notOk(nodeConflict('indexIncompatible', issue.path.join('/')));
  }
  const pk = blindCast<
    PrimaryKey,
    'a not-found primary-key issue always carries the expected PrimaryKey node'
  >(issue.expected);
  return ok([
    new AddPrimaryKeyCall(schemaName, tableName, pk.name ?? defaultPrimaryKeyName(tableName), [
      ...pk.columns,
    ]),
  ]);
}

function referentialActionMatches(
  expected: SqlForeignKeyIR['onDelete'],
  actual: SqlForeignKeyIR['onDelete'],
): boolean {
  const normalizedExpected = expected === 'noAction' ? undefined : expected;
  if (normalizedExpected === undefined) return true;
  const normalizedActual = actual === 'noAction' ? undefined : actual;
  return normalizedExpected === normalizedActual;
}

/**
 * Whether `actual`'s referential actions satisfy `expected`'s declared actions,
 * matching `SqlForeignKeyIR.isEqualTo`'s action check so the planner can tell
 * a name-only foreign-key diff from an action change.
 */
export function foreignKeyActionsMatch(
  expected: SqlForeignKeyIR,
  actual: SqlForeignKeyIR,
): boolean {
  return (
    referentialActionMatches(expected.onDelete, actual.onDelete) &&
    referentialActionMatches(expected.onUpdate, actual.onUpdate)
  );
}

function mapForeignKeyNodeIssue(
  issue: SchemaDiffIssue,
  schemaName: string,
  tableName: string,
): Result<readonly PostgresOpFactoryCall[], SqlPlannerConflict> {
  if (issueOutcome(issue) === 'not-found') {
    const fk = blindCast<
      SqlForeignKeyIR,
      'a not-found foreign-key issue always carries the expected foreign-key node'
    >(issue.expected);
    return ok([new AddForeignKeyCall(schemaName, tableName, fkSpecFromNode(fk, tableName))]);
  }
  if (issueOutcome(issue) === 'not-expected') {
    const fk = blindCast<
      SqlForeignKeyIR,
      'a not-expected foreign-key issue always carries the actual foreign-key node'
    >(issue.actual);
    const name = fk.name ?? defaultForeignKeyName(tableName, fk.columns);
    return ok([new DropConstraintCall(schemaName, tableName, name, 'foreignKey')]);
  }
  const expected = blindCast<
    SqlForeignKeyIR,
    'a not-equal foreign-key issue always carries the expected foreign-key node'
  >(issue.expected);
  const actual = blindCast<
    SqlForeignKeyIR,
    'a not-equal foreign-key issue always carries the actual foreign-key node'
  >(issue.actual);
  const actualName = actual.name ?? defaultForeignKeyName(tableName, actual.columns);
  const expectedName = expected.name ?? defaultForeignKeyName(tableName, expected.columns);
  if (foreignKeyActionsMatch(expected, actual) && actualName !== expectedName) {
    return ok([
      new RenameConstraintCall(schemaName, tableName, 'foreignKey', actualName, expectedName),
    ]);
  }
  // Postgres cannot change a foreign key's actions in place.
  return ok([
    new DropConstraintCall(schemaName, tableName, actualName, 'foreignKey'),
    new AddForeignKeyCall(schemaName, tableName, fkSpecFromNode(expected, tableName)),
  ]);
}

function mapUniqueNodeIssue(
  issue: SchemaDiffIssue,
  schemaName: string,
  tableName: string,
): Result<readonly PostgresOpFactoryCall[], SqlPlannerConflict> {
  if (issueOutcome(issue) === 'not-found') {
    const unique = blindCast<
      SqlUniqueIR,
      'a not-found unique issue always carries the expected unique node'
    >(issue.expected);
    const name = unique.name ?? defaultUniqueName(tableName, unique.columns);
    return ok([new AddUniqueCall(schemaName, tableName, name, [...unique.columns])]);
  }
  if (issueOutcome(issue) === 'not-expected') {
    const unique = blindCast<
      SqlUniqueIR,
      'a not-expected unique issue always carries the actual unique node'
    >(issue.actual);
    const name = unique.name ?? defaultUniqueName(tableName, unique.columns);
    return ok([new DropConstraintCall(schemaName, tableName, name, 'unique')]);
  }
  const expected = blindCast<
    SqlUniqueIR,
    'a not-equal unique issue always carries the expected unique node'
  >(issue.expected);
  const actual = blindCast<
    SqlUniqueIR,
    'a not-equal unique issue always carries the actual unique node'
  >(issue.actual);
  const actualName = actual.name ?? defaultUniqueName(tableName, actual.columns);
  const expectedName = expected.name ?? defaultUniqueName(tableName, expected.columns);
  if (actualName !== expectedName) {
    return ok([
      new RenameConstraintCall(schemaName, tableName, 'unique', actualName, expectedName),
    ]);
  }
  return notOk(nodeConflict('indexIncompatible', issue.path.join('/')));
}

/**
 * The CreateIndexCall for a name-identified index node: the node's own name
 * verbatim, its element list (column tuple or opaque expression), and the
 * unique/type/options/where attributes carried through.
 */
export function createIndexCallFromNode(
  index: SqlIndexIR,
  schemaName: string,
  tableName: string,
): CreateIndexCall {
  const extras: {
    type?: string;
    options?: Record<string, unknown>;
    where?: string;
    unique?: boolean;
  } = {};
  if (index.type !== undefined) extras.type = index.type;
  if (index.options !== undefined) extras.options = index.options;
  if (index.where !== undefined) extras.where = index.where;
  if (index.unique) extras.unique = true;
  return new CreateIndexCall(
    schemaName,
    tableName,
    index.name,
    index.columns !== undefined
      ? { columns: [...index.columns] }
      : { expression: index.expression ?? '' },
    extras,
  );
}

function mapIndexNodeIssue(
  issue: SchemaDiffIssue,
  schemaName: string,
  tableName: string,
): Result<readonly PostgresOpFactoryCall[], SqlPlannerConflict> {
  if (issueOutcome(issue) === 'not-found') {
    const index = blindCast<
      SqlIndexIR,
      'a not-found index issue always carries the expected index node'
    >(issue.expected);
    return ok([createIndexCallFromNode(index, schemaName, tableName)]);
  }
  if (issueOutcome(issue) === 'not-expected') {
    const index = blindCast<
      SqlIndexIR,
      'a not-expected index issue always carries the actual index node'
    >(issue.actual);
    return ok([new DropIndexCall(schemaName, tableName, index.name)]);
  }
  return notOk(nodeConflict('indexIncompatible', issue.path.join('/')));
}

/**
 * The index treatment: a missing check is added, an undeclared live check is
 * dropped, and a paired divergence is a conflict. `not-equal` is reachable only
 * for an exact-named expected check — a wire-named one compares by name, so a
 * changed predicate re-suffixes the name and arrives as missing + extra
 * instead.
 */
function mapCheckNodeIssue(
  issue: SchemaDiffIssue,
  schemaName: string,
  tableName: string,
): Result<readonly PostgresOpFactoryCall[], SqlPlannerConflict> {
  if (issueOutcome(issue) === 'not-found') {
    const check = blindCast<
      SqlCheckConstraintIR,
      'a not-found check issue always carries the expected check node'
    >(issue.expected);
    return ok([new AddCheckConstraintCall(schemaName, tableName, check.name, check.expression)]);
  }
  if (issueOutcome(issue) === 'not-expected') {
    const check = blindCast<
      SqlCheckConstraintIR,
      'a not-expected check issue always carries the actual check node'
    >(issue.actual);
    return ok([new DropCheckConstraintCall(schemaName, tableName, check.name)]);
  }
  return notOk(nodeConflict('unsupportedOperation', issue.path.join('/')));
}

/**
 * Maps one node-typed diff issue to its migration call(s), dispatching on the
 * node's `nodeKind` and the issue's presence-derived `issueOutcome`, reading
 * nodes and resolving column DDL from `codecRef` via `column-ddl-rendering.ts`.
 */
export function mapNodeIssueToCall(
  issue: SchemaDiffIssue,
  ctx: StrategyContext,
): Result<readonly PostgresOpFactoryCall[], SqlPlannerConflict> {
  const node = issueNode(issue);
  if (node === undefined) {
    return notOk(
      nodeConflict(
        'unsupportedOperation',
        `Issue carries neither an expected nor an actual node: ${issue.path.join('/')}`,
      ),
    );
  }
  if (node.nodeKind === PostgresSchemaNodeKind.namespace) {
    if (issueOutcome(issue) !== 'not-found') {
      return notOk(
        nodeConflict('unsupportedOperation', `Unexpected namespace drift: ${issue.path.join('/')}`),
      );
    }
    const namespace = blindCast<
      PostgresNamespaceSchemaNode,
      'a namespace-presence issue always carries a PostgresNamespaceSchemaNode'
    >(issue.expected);
    return ok([new CreateSchemaCall(namespace.schemaName)]);
  }

  if (node.nodeKind === PostgresSchemaNodeKind.nativeEnum) {
    return mapNativeEnumNodeIssue(issue, ctx);
  }

  if (node.nodeKind === PostgresSchemaNodeKind.extension) {
    return mapExtensionNodeIssue(issue);
  }

  const ddlSchemaName = issueSchemaName(issue);
  const tableName = issueTableName(issue);
  if (ddlSchemaName === undefined || tableName === undefined) {
    return notOk(
      nodeConflict(
        'unsupportedOperation',
        `Issue has no schema/table in its path: ${issue.path.join('/')}`,
      ),
    );
  }
  const schemaName = emissionSchemaName(ctx, ddlSchemaName);

  switch (node.nodeKind) {
    case PostgresSchemaNodeKind.table:
      return mapTableNodeIssue(issue, schemaName, ddlSchemaName);
    case RelationalSchemaNodeKind.column:
      return mapColumnNodeIssue(issue, schemaName, tableName, ctx.dataTypes);
    case RelationalSchemaNodeKind.columnDefault: {
      const columnName = issueColumnName(issue);
      if (columnName === undefined) {
        return notOk(
          nodeConflict(
            'unsupportedOperation',
            `Default issue has no column in its path: ${issue.path.join('/')}`,
          ),
        );
      }
      return mapColumnDefaultNodeIssue(issue, schemaName, tableName, columnName, ctx.types);
    }
    case RelationalSchemaNodeKind.primaryKey:
      return mapPrimaryKeyNodeIssue(issue, schemaName, tableName);
    case RelationalSchemaNodeKind.foreignKey:
      return mapForeignKeyNodeIssue(issue, schemaName, tableName);
    case RelationalSchemaNodeKind.unique:
      return mapUniqueNodeIssue(issue, schemaName, tableName);
    case RelationalSchemaNodeKind.index:
      return mapIndexNodeIssue(issue, schemaName, tableName);
    case RelationalSchemaNodeKind.check:
      return mapCheckNodeIssue(issue, schemaName, tableName);
    default:
      return notOk(nodeConflict('unsupportedOperation', `Unhandled node kind: ${node.nodeKind}`));
  }
}

export interface IssuePlannerOptions {
  readonly issues: readonly SchemaDiffIssue[];
  readonly toContract: Contract<SqlStorage>;
  readonly fromContract: Contract<SqlStorage> | null;
  readonly schemaName: string;
  readonly codecHooks: ReadonlyMap<string, CodecControlHooks>;
  /** The composed stack's codecs and data types, which write each column's type. */
  readonly types: TypeLookups;
  /**
   * Current database schema IR. Strategies read this to detect whether a
   * structure already exists (e.g. `buildSchemaLookupMap` for shared-temp-
   * default safety, extension dependency checks). Defaults to an empty schema
   * when omitted so the planner can still run over "fresh DB" contract
   * snapshots.
   */
  readonly schema?: SqlSchemaIR;
  /** The whole start tree of the plan, every namespace. */
  readonly startTree: PostgresDatabaseSchemaNode;
  /** The whole end tree of the plan, every namespace. */
  readonly endTree: PostgresDatabaseSchemaNode;
  /** Whether the plan may drop a foreign key of the start tree, by the rules that filtered `issues`. */
  readonly foreignKeyDropAuthority: StrategyContext['foreignKeyDropAuthority'];
  /**
   * Operation-class policy. `planIssues` filters calls whose `operationClass`
   * is not in `policy.allowedOperationClasses` and surfaces them as conflicts
   * instead of emitting disallowed DDL. Defaults to additive-only.
   */
  readonly policy?: MigrationOperationPolicy;
  /**
   * Framework components participating in this composition. Available to
   * future strategies that may consult component metadata at plan time.
   */
  readonly frameworkComponents?: ReadonlyArray<TargetBoundComponentDescriptor<'sql', string>>;
  /** The columns of the fields convert and backfill statements name; none when omitted. */
  readonly statementColumns?: FieldStatementColumns;
  readonly strategies?: readonly CallMigrationStrategy[];
}

/**
 * Runs the ordered strategy list over the node-typed diff issues, maps
 * leftover issues via {@link mapNodeIssueToCall}, applies operation-class
 * policy gating, and buckets calls into the fixed DDL emission order (dep →
 * drop → table → column → recipe → alter → primaryKey → unique → index →
 * foreignKey).
 */
export function planIssues(
  options: IssuePlannerOptions,
): Result<IssuePlannerValue, readonly SqlPlannerConflict[]> {
  const policyProvided = options.policy !== undefined;
  const policy = options.policy ?? DEFAULT_POLICY;
  const schema = options.schema ?? emptySchemaIR();
  const frameworkComponents = options.frameworkComponents ?? [];

  const context: StrategyContext = {
    toContract: options.toContract,
    fromContract: options.fromContract,
    schemaName: options.schemaName,
    codecHooks: options.codecHooks,
    types: options.types,
    schema,
    startTree: options.startTree,
    endTree: options.endTree,
    allIssues: options.issues,
    foreignKeyDropAuthority: options.foreignKeyDropAuthority,
    policy,
    frameworkComponents,
    statementColumns: options.statementColumns ?? { convert: [], backfill: [] },
    dataTypes: stackDataTypes(frameworkComponents),
  };

  const strategies = options.strategies ?? postgresPlannerStrategies;

  let remaining = options.issues;
  const recipeCalls: PostgresOpFactoryCall[] = [];
  const bucketablePatternCalls: PostgresOpFactoryCall[] = [];
  const conflicts: SqlPlannerConflict[] = [];

  for (const strategy of strategies) {
    const result = strategy(remaining, context);
    if (result.kind === 'match') {
      remaining = result.issues;
      conflicts.push(...(result.conflicts ?? []));
      if (result.recipe) {
        recipeCalls.push(...result.calls);
      } else {
        bucketablePatternCalls.push(...result.calls);
      }
    }
  }

  // Dependency-graph order: a topological sort over the issues' `dependsOn`
  // cross-links and containment edges (the ordering law drives edge direction
  // by presence), path-tiebroken for determinism. `classifyCall` bucketing
  // downstream fixes the coarse cross-entity DDL sequence; this settles the
  // order within each bucket (notably the teardown order among drops).
  const sorted = orderIssuesByDependencies(remaining);

  const defaultCalls: PostgresOpFactoryCall[] = [];

  for (const issue of sorted) {
    const result = mapNodeIssueToCall(issue, context);
    if (result.ok) {
      defaultCalls.push(...result.value);
    } else {
      conflicts.push(result.failure);
    }
  }

  const allowed = policy.allowedOperationClasses;
  let gatedDefault = defaultCalls;
  let gatedRecipe = recipeCalls;
  let gatedBucketable = bucketablePatternCalls;
  if (policyProvided) {
    const keepIfAllowed = (bucket: PostgresOpFactoryCall[]) => (call: PostgresOpFactoryCall) => {
      if (allowed.includes(call.operationClass)) {
        bucket.push(call);
        return;
      }
      conflicts.push(conflictForDisallowedCall(call, allowed));
    };
    const gatedDefaultBucket: PostgresOpFactoryCall[] = [];
    const gatedRecipeBucket: PostgresOpFactoryCall[] = [];
    const gatedBucketableBucket: PostgresOpFactoryCall[] = [];
    defaultCalls.forEach(keepIfAllowed(gatedDefaultBucket));
    recipeCalls.forEach(keepIfAllowed(gatedRecipeBucket));
    bucketablePatternCalls.forEach(keepIfAllowed(gatedBucketableBucket));
    gatedDefault = gatedDefaultBucket;
    gatedRecipe = gatedRecipeBucket;
    gatedBucketable = gatedBucketableBucket;
  }

  if (conflicts.length > 0) {
    return notOk(conflicts);
  }

  const combinedBucketable = [...gatedDefault, ...gatedBucketable];
  const byCategory = (cat: CallCategory) =>
    combinedBucketable.filter((c) => classifyCall(c) === cat);

  const calls: PostgresOpFactoryCall[] = [
    ...byCategory('dep').sort((a, b) => depRank(a) - depRank(b)),
    ...byCategory('drop').sort((a, b) => dropRank(a) - dropRank(b)),
    // DROP TYPE after every table drop — a managed enum type can only go once
    // no live column still uses it.
    ...byCategory('dropType'),
    ...byCategory('table'),
    // DROP SCHEMA after the tables it held are dropped or moved out.
    ...byCategory('dropSchema'),
    ...byCategory('column'),
    ...gatedRecipe,
    ...byCategory('alter'),
    ...byCategory('primaryKey'),
    ...byCategory('unique'),
    ...byCategory('index'),
    ...byCategory('foreignKey'),
    // Enablement changes run after all relational DDL (the table must exist)
    // and before the policy creates the planner appends after `planIssues` —
    // the same position the retired imperative enable-on-first-policy used.
    ...byCategory('rlsEnable'),
  ];

  return ok({ calls });
}
