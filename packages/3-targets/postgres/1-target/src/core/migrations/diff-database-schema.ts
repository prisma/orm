import { type Contract, type ControlPolicy, UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import type { SqlSchemaDiffInput, SqlSchemaDiffResult } from '@internal/family-sql/control';
import { sqlTypeLookupsOf } from '@internal/family-sql/control';
import type { TargetBoundComponentDescriptor } from '@internal/framework-components/components';
import type { DiffableNode, SchemaDiffIssue } from '@internal/framework-components/control';
import { diffSchemas, issueOutcome } from '@internal/framework-components/control';
import type { SqlStorage } from '@internal/sql-contract/types';
import { type SqlSchemaIRNode, SqlViewColumnIR, SqlViewIR } from '@internal/sql-schema-ir/types';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { postgresResolveDefault } from '../default-normalizer';
import { ownEntry } from '../own-entry';
import type { PostgresContract } from '../postgres-schema';
import { PostgresDatabaseSchemaNode } from '../schema-ir/postgres-database-schema-node';
import { PostgresExtensionSchemaNode } from '../schema-ir/postgres-extension-schema-node';
import { PostgresNamespaceSchemaNode } from '../schema-ir/postgres-namespace-schema-node';
import { PostgresPolicySchemaNode } from '../schema-ir/postgres-policy-schema-node';
import type { SqlSchemaDiffNode } from '../schema-ir/schema-node-kinds';
import { contractToPostgresDatabaseSchemaNode } from './contract-to-postgres-database-schema-node';
import { resolvePostgresNodeIssueControlPolicySubject } from './control-policy';
import { withViewColumnTypeAdvice } from './view-column-type-advice';

/**
 * Whether a diff issue's subject node is cluster-scoped — it carries its own
 * `namespaceId` field (only role and policy diff nodes do) and that
 * coordinate is the unbound sentinel, meaning the node is not owned by any
 * schema/namespace. A role node is always cluster-scoped (roles are
 * cluster-level objects); a policy node's `namespaceId` is always its
 * table's resolved DDL schema, never the sentinel. Namespace-ownership
 * scoping (which compares `issue.path[1]` against the set of DDL schemas
 * the contract owns) makes no sense for a cluster-scoped subject — its path
 * segment at that index is the object's own name, not a schema name — so
 * such an issue bypasses that scoping entirely.
 */
function isClusterScopedIssue(issue: SchemaDiffIssue): boolean {
  const node = issue.expected ?? issue.actual;
  return node !== undefined && nodeNamespaceId(node) === UNBOUND_NAMESPACE_ID;
}

function nodeNamespaceId(node: DiffableNode): string | undefined {
  if (!Object.hasOwn(node, 'namespaceId')) return undefined;
  return blindCast<
    { namespaceId: string },
    'presence of an own namespaceId field was just checked via Object.hasOwn'
  >(node).namespaceId;
}

/**
 * The installed extension a `not-expected` issue reports, if it reports one. An extension the contract does not declare is never this contract's to report or drop: Postgres always has `plpgsql`, hosts preinstall many more, and a sibling contract space may declare it. Only a plan drops one, and only one its origin contract declared.
 */
function undeclaredExtensionName(issue: SchemaDiffIssue): string | undefined {
  if (issueOutcome(issue) !== 'not-expected' || issue.actual === undefined) return undefined;
  const node = blindCast<SqlSchemaIRNode, 'every Postgres diff-tree node is a SqlSchemaIRNode'>(
    issue.actual,
  );
  return PostgresExtensionSchemaNode.is(node) ? node.name : undefined;
}

/**
 * Whether a `not-expected` issue reports a policy on a table the contract does not declare. Such a policy is not listed: a policy set belongs to the table it attaches to, so only the table is. Strict verification lists the table with its columns and indexes, but not its policies, and a plan drops the policies only by dropping the table.
 */
function isPolicyOnUndeclaredTable(
  issue: SchemaDiffIssue,
  expected: PostgresDatabaseSchemaNode,
): boolean {
  if (issueOutcome(issue) !== 'not-expected' || issue.actual === undefined) return false;
  const node = blindCast<SqlSchemaIRNode, 'every Postgres diff-tree node is a SqlSchemaIRNode'>(
    issue.actual,
  );
  if (!PostgresPolicySchemaNode.is(node)) return false;
  const [, schemaName, tableName] = issue.path;
  if (schemaName === undefined || tableName === undefined) return false;
  return ownEntry(ownEntry(expected.namespaces, schemaName)?.tables, tableName) === undefined;
}

function ownedSchemaNames(expected: PostgresDatabaseSchemaNode): ReadonlySet<string> {
  const policyNamespaces = Object.values(expected.namespaces).flatMap((ns) =>
    Object.values(ns.tables).flatMap((t) => t.policies.map((p) => p.namespaceId)),
  );
  return new Set([...policyNamespaces, ...expected.existingSchemas]);
}

/**
 * Drops contract namespaces that declare no tables from the verdict-diff
 * expected tree and the owned-schema set. The legacy relational
 * walk skipped a table-less namespace (e.g. an enums-only schema) before
 * pairing, so neither its DDL schema's absence nor that schema's live
 * contents ever reached the verdict — the pruned tree reproduces that. The
 * prune loses no expected policies: policies attach to tables, so a
 * table-less namespace carries none (the projection throws on a policy
 * referencing an absent table).
 */
function pruneTableLessNamespaces(
  expected: PostgresDatabaseSchemaNode,
): PostgresDatabaseSchemaNode {
  const namespaces = Object.fromEntries(
    Object.entries(expected.namespaces).filter(([, ns]) => Object.keys(ns.tables).length > 0),
  );
  return new PostgresDatabaseSchemaNode({
    namespaces,
    roles: [...expected.roles],
    extensions: [...expected.extensions],
    existingSchemas: expected.existingSchemas.filter((s) => ownEntry(namespaces, s) !== undefined),
    serverVersionNumber: expected.serverVersionNumber,
    ...ifDefined('derivedFrom', expected.derivedFrom),
  });
}

/**
 * The contract namespaces a diff compares: those with tables, whole, and of one that has only views, the views and the native enum types. Such a schema stays out of `existingSchemas`, so nothing else in it counts as the contract's.
 */
function namespacesToCompare(expected: PostgresDatabaseSchemaNode): PostgresDatabaseSchemaNode {
  const withTables = pruneTableLessNamespaces(expected);
  const viewsOnly = Object.entries(expected.namespaces).filter(
    ([schemaName, ns]) =>
      ownEntry(withTables.namespaces, schemaName) === undefined && ns.views !== undefined,
  );
  return new PostgresDatabaseSchemaNode({
    namespaces: {
      ...withTables.namespaces,
      ...Object.fromEntries(
        viewsOnly.map(([schemaName, { views, nativeEnums }]) => [
          schemaName,
          new PostgresNamespaceSchemaNode({
            schemaName,
            tables: {},
            nativeEnums,
            ...ifDefined('views', views),
          }),
        ]),
      ),
    },
    roles: withTables.roles,
    extensions: withTables.extensions,
    existingSchemas: withTables.existingSchemas,
    serverVersionNumber: withTables.serverVersionNumber,
    ...ifDefined('derivedFrom', withTables.derivedFrom),
  });
}

/**
 * Resolves a verdict-diff issue's subject's declared control policy directly
 * from the contract, by delegating to the same node-typed resolver
 * ({@link resolvePostgresNodeIssueControlPolicySubject}) the planner uses to
 * gate DDL calls. `undefined` when the issue resolves to no contract subject.
 *
 * A role issue resolves through that same resolver to `external`
 * unconditionally (see its role branch), regardless of the contract's own
 * default policy: a role is referenced by the contract but not owned, and
 * `external`'s existing semantics — a missing declared subject still fails,
 * every extra is suppressed — are exactly the wanted asymmetric grading for
 * a cluster object the framework does not own.
 */
function resolveControlPolicy(
  issue: SchemaDiffIssue,
  contract: Contract<SqlStorage>,
): ControlPolicy | undefined {
  const nodeIssue = blindCast<
    SchemaDiffIssue<SqlSchemaDiffNode>,
    'every node in a Postgres schema diff tree is a SqlSchemaDiffNode'
  >(issue);
  return resolvePostgresNodeIssueControlPolicySubject(nodeIssue, contract)
    ?.explicitNodeControlPolicy;
}

/**
 * The Postgres full-tree node diff for the family verify verdict: derive
 * the expected tree (resolved leaf values, FK schemas
 * resolved, namespaces with neither tables nor views pruned), run the generic
 * differ over the trees as derived, and scope out `not-expected` findings under namespaces the
 * contract does not own, and policies on tables it does not declare. Ownership scoping bypasses
 * cluster-scoped subjects (roles today). The codec `verifyType`
 * hooks run once per contract namespace with tables against that
 * namespace's paired actual node (the hooks read namespace-scoped state
 * such as `nativeEnums`).
 */
export function diffPostgresSchema(input: SqlSchemaDiffInput): SqlSchemaDiffResult {
  const postgresContract = blindCast<
    PostgresContract,
    'diffPostgresSchema is only called with a postgres contract'
  >(input.contract);
  PostgresDatabaseSchemaNode.assert(input.schema);
  const actual = input.schema;
  const types = sqlTypeLookupsOf(input.frameworkComponents);
  const expected = namespacesToCompare(
    contractToPostgresDatabaseSchemaNode(postgresContract, {
      annotationNamespace: 'pg',
      dataTypeLookup: types.dataTypeLookup,
      codecLookup: types.codecLookup,
      resolveDefault: postgresResolveDefault,
    }),
  );
  const owned = ownedSchemaNames(expected);
  const issues = diffSchemas(expected, actual).filter((issue) => {
    if (undeclaredExtensionName(issue) !== undefined) return false;
    if (isPolicyOnUndeclaredTable(issue, expected)) return false;
    if (issueOutcome(issue) !== 'not-expected') return true;
    if (isClusterScopedIssue(issue)) return true;
    const namespaceSegment = issue.path[1];
    return namespaceSegment === undefined || owned.has(namespaceSegment);
  });
  const namespacePairs = Object.values(expected.namespaces)
    .filter((ns) => Object.keys(ns.tables).length > 0)
    .map((ns) => ({ actual: ownEntry(actual.namespaces, ns.schemaName) }));
  return {
    issues: withViewColumnTypeAdvice(issues, input.pslContext),
    resolveControlPolicy: (issue) => resolveControlPolicy(issue, postgresContract),
    namespacePairs,
  };
}

/**
 * Adds an empty namespace node to the actual tree for every expected namespace
 * absent from it. The relational plan diff pairs on namespace: a contract
 * namespace whose live schema does not exist yet must surface each of its
 * tables as `not-found` (→ `CREATE TABLE`), NOT as a single namespace
 * `not-found` that subtree-coalescing would collapse (leaving `CREATE SCHEMA`
 * with no tables). Padding makes the namespaces pair, so only table/column/
 * policy drift surfaces; `CREATE SCHEMA` comes separately from the synthesized
 * namespace-presence stitch (`verifyPostgresNamespacePresence`), never from the
 * tree diff — matching the retired per-namespace-paired relational walk, which
 * paired a missing schema against an empty namespace node.
 */
function padActualNamespaces(
  expected: PostgresDatabaseSchemaNode,
  actual: PostgresDatabaseSchemaNode,
): PostgresDatabaseSchemaNode {
  const missing = Object.keys(expected.namespaces).filter(
    (schemaName) => ownEntry(actual.namespaces, schemaName) === undefined,
  );
  if (missing.length === 0) return actual;
  const namespaces: Record<string, PostgresNamespaceSchemaNode> = Object.fromEntries([
    ...Object.entries(actual.namespaces),
    ...missing.map((schemaName) => [
      schemaName,
      new PostgresNamespaceSchemaNode({ schemaName, tables: {} }),
    ]),
  ]);
  return new PostgresDatabaseSchemaNode({
    namespaces,
    roles: [...actual.roles],
    extensions: [...actual.extensions],
    existingSchemas: [...actual.existingSchemas],
    serverVersionNumber: actual.serverVersionNumber,
    ...ifDefined('derivedFrom', actual.derivedFrom),
  });
}

export interface PostgresPlanDiff {
  /** The desired ("end") tree — resolved leaf values (incl. `codecRef`) on every column, without the namespaces that have neither tables nor views. */
  readonly expected: PostgresDatabaseSchemaNode;
  /** The live ("start") tree, padded with empty namespaces so a missing schema's tables pair. */
  readonly actual: PostgresDatabaseSchemaNode;
  /** The one node diff over the two trees: relational + policy drift, cluster-scope-aware ownership filtered. */
  readonly issues: readonly SchemaDiffIssue<SqlSchemaDiffNode>[];
  /** What differs in the views, in every schema of either tree. No plan creates, changes or drops one, so these are apart from `issues`. */
  readonly viewIssues: readonly SchemaDiffIssue<SqlSchemaDiffNode>[];
  /** The DDL schemas whose live objects the plan owns, so a live object of one the contract leaves out reaches the diff to drop. */
  readonly ownedSchemas: ReadonlySet<string>;
}

function isViewNode(node: DiffableNode | undefined): boolean {
  if (node === undefined) return false;
  const schemaNode = blindCast<
    SqlSchemaIRNode,
    'every Postgres diff-tree node is a SqlSchemaIRNode'
  >(node);
  return SqlViewIR.is(schemaNode) || SqlViewColumnIR.is(schemaNode);
}

/**
 * The Postgres planner's diff input: the SAME tree-building
 * `diffPostgresSchema` uses (FK schemas resolved,
 * namespaces with neither tables nor views pruned, cluster-scope-aware ownership filter) plus
 * actual namespace padding (so a missing
 * schema's tables surface as `not-found` instead of a swallowed namespace
 * `not-found`). One differ drives both verify and plan; this is the
 * plan-side derivation. The single issue list covers tables / columns /
 * constraints / indexes / defaults AND policies; what differs in views
 * is in a list of its own — the caller splits the rest
 * (relational → `mapNodeIssueToCall`; policy → RLS ops) and stitches in
 * `CREATE SCHEMA` separately.
 */
export function buildPostgresPlanDiff(input: {
  readonly contract: Contract<SqlStorage>;
  readonly actualSchema: SqlSchemaIRNode;
  readonly frameworkComponents: ReadonlyArray<TargetBoundComponentDescriptor<'sql', string>>;
  /**
   * The DDL schemas the plan's origin contract declares. Their live objects are this plan's too,
   * so a schema the destination no longer declares reaches the diff as extras to drop.
   */
  readonly originSchemas?: readonly string[];
  /** The extensions the plan's origin contract declares: one the destination no longer declares is dropped. */
  readonly originExtensions?: readonly string[];
}): PostgresPlanDiff {
  const postgresContract = blindCast<
    PostgresContract,
    'buildPostgresPlanDiff is only called with a postgres contract'
  >(input.contract);
  PostgresDatabaseSchemaNode.assert(input.actualSchema);
  const actual = input.actualSchema;
  const types = sqlTypeLookupsOf(input.frameworkComponents);
  const projectionOptions = {
    annotationNamespace: 'pg',
    dataTypeLookup: types.dataTypeLookup,
    codecLookup: types.codecLookup,
    resolveDefault: postgresResolveDefault,
  };
  const expected = namespacesToCompare(
    contractToPostgresDatabaseSchemaNode(postgresContract, projectionOptions),
  );
  const paddedActual = padActualNamespaces(expected, actual);
  const originSchemas = input.originSchemas ?? [];
  const originExtensions = new Set(input.originExtensions ?? []);
  const owned = new Set([...ownedSchemaNames(expected), ...originSchemas]);
  const allIssues = blindCast<
    readonly SchemaDiffIssue<SqlSchemaDiffNode>[],
    'both trees are PostgresDatabaseSchemaNodes, so every diff-issue node is a SqlSchemaDiffNode'
  >(diffSchemas(expected, paddedActual));
  const isViewIssue = (issue: SchemaDiffIssue<SqlSchemaDiffNode>) =>
    isViewNode(issue.expected ?? issue.actual);
  const issues = allIssues.filter((issue) => {
    if (isViewIssue(issue)) return false;
    const extensionName = undeclaredExtensionName(issue);
    if (extensionName !== undefined) return originExtensions.has(extensionName);
    if (isPolicyOnUndeclaredTable(issue, expected)) return false;
    if (issueOutcome(issue) !== 'not-expected') return true;
    if (isClusterScopedIssue(issue)) return true;
    const namespaceSegment = issue.path[1];
    return namespaceSegment === undefined || owned.has(namespaceSegment);
  });
  return {
    expected,
    actual: paddedActual,
    issues,
    viewIssues: allIssues.filter(isViewIssue),
    ownedSchemas: owned,
  };
}
