import type { Contract, ControlPolicy } from '@internal/contract/types';
import type {
  SqlDatabaseCapabilitiesNotProvidedFn,
  SqlSchemaDiffResult,
} from '@internal/family-sql/control';
import { contractToSchemaIR, sqlTypeLookupsOf } from '@internal/family-sql/control';
import { verifySqlSchemaByDiff } from '@internal/family-sql/diff';
import type { TypeLookups } from '@internal/framework-components/codec';
import type { TargetBoundComponentDescriptor } from '@internal/framework-components/components';
import type {
  SchemaDiffIssue,
  VerifyDatabaseSchemaResult,
} from '@internal/framework-components/control';
import { diffSchemas } from '@internal/framework-components/control';
import { entityAt } from '@internal/framework-components/ir';
import type { SqlStorage, StorageTable, StorageView } from '@internal/sql-contract/types';
import type {
  SqlColumnIRInput,
  SqlSchemaIRInput,
  SqlSchemaIRNode,
  SqlTableIRInput,
} from '@internal/sql-schema-ir/types';
import { relationalNodeGranularity, SqlColumnIR, SqlSchemaIR } from '@internal/sql-schema-ir/types';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { sqliteResolveDefault } from '../default-normalizer';
import { declaredViewNamed } from './view-planning';
import { isViewIssue, sqliteViewTypes, withSqliteViewAdvice } from './view-types';

interface SqliteDiffDatabaseSchemaInput {
  readonly contract: Contract<SqlStorage>;
  readonly actualSchema: SqlSchemaIRNode;
  readonly strict: boolean;
  readonly frameworkComponents: ReadonlyArray<TargetBoundComponentDescriptor<'sql', string>>;
  readonly databaseCapabilitiesNotProvided: SqlDatabaseCapabilitiesNotProvidedFn | undefined;
}

/**
 * The SQLite expected-side projection: contract → flat relational schema IR.
 *
 * Each column's type is written from the data type its codec represents.
 * Every expected column also carries its `codecRef` unconditionally
 * (Decision 5) — the planner's op-builders resolve DDL rendering from it at
 * plan time, so no separate render stamper is threaded here.
 */
export function sqliteContractToSchema(
  contract: Contract<SqlStorage> | null,
  types: TypeLookups,
): SqlSchemaIR {
  // SQLite is single-schema: every contract FK targets the unbound namespace
  // node, so derivation stamps no referenced namespace — the same absence
  // flat introspection produces — and the derived expected FK pairs with its
  // introspected counterpart by construction. No pre-diff pass, no flag.
  return contractToSchemaIR(contract, {
    annotationNamespace: 'sqlite',
    resolveDefault: sqliteResolveDefault,
    dataTypeLookup: types.dataTypeLookup,
    codecLookup: types.codecLookup,
  });
}

/**
 * The SQLite schema verify: the full-tree node-diff verdict wrapped in the
 * issue-based result envelope. Used by the runner's post-apply check; the
 * family `verifySchema` runs the same composition via the descriptor hook.
 */
export function verifySqliteDatabaseSchema(
  input: SqliteDiffDatabaseSchemaInput,
): VerifyDatabaseSchemaResult {
  return verifySqlSchemaByDiff({
    contract: input.contract,
    schema: input.actualSchema,
    strict: input.strict,
    frameworkComponents: input.frameworkComponents,
    diffSchema: diffSqliteSchema,
    granularityOf: relationalNodeGranularity,
    databaseCapabilitiesNotProvided: input.databaseCapabilitiesNotProvided,
  });
}

/**
 * Resolves the declared control policy of a verdict-diff issue's subject, a table or a view,
 * directly from the contract. SQLite's expected tree is flat, so the issue
 * path carries no namespace segment — `path[1]` is the entity's name (`path[0]`
 * is the tree root's own id); every contract namespace is searched for that
 * name (names are globally unique in the flat tree — duplicates across
 * namespaces are rejected earlier, at `contractToSchemaIR`).
 */
function resolveControlPolicy(
  issue: SchemaDiffIssue,
  contract: Contract<SqlStorage>,
): ControlPolicy | undefined {
  const entityName = issue.path[1];
  if (entityName === undefined) return undefined;
  const entityKind = isViewIssue(issue) ? 'view' : 'table';
  for (const namespaceId of Object.keys(contract.storage.namespaces)) {
    const entity = entityAt<StorageTable | StorageView>(contract.storage, {
      namespaceId,
      entityKind,
      entityName,
    });
    if (entity !== undefined) return entity.control;
  }
  return undefined;
}

/**
 * The SQLite full-tree node diff for the family verify verdict: derive the
 * expected flat tree with resolved leaf values (parameterized types written
 * with their parameters; FK nodes born with the flat empty
 * `resolvedReferencedNamespace`), and run the generic differ over the trees
 * as derived. Flat targets need no ownership scoping. The codec `verifyType`
 * hooks run once per contract namespace with tables, each against the sole
 * flat actual root — exactly the legacy per-namespace pairing.
 */
export function diffSqliteSchema(input: {
  readonly contract: Contract<SqlStorage>;
  readonly schema: SqlSchemaIRNode;
  readonly frameworkComponents: ReadonlyArray<TargetBoundComponentDescriptor<'sql', string>>;
}): SqlSchemaDiffResult {
  const types = sqlTypeLookupsOf(input.frameworkComponents);
  const expected = sqliteContractToSchema(input.contract, types);
  const actual =
    input.schema instanceof SqlSchemaIR
      ? input.schema
      : blindCast<
          SqlSchemaIR,
          'the SQLite introspection adapter always produces a flat SqlSchemaIR root'
        >(input.schema);
  const views = sqliteViewTypes(
    expected,
    actual,
    (name) => declaredViewNamed(input.contract, name)?.control === 'observed',
  );
  const issues = withSqliteViewAdvice(diffSchemas(expected, views.actual));
  const namespacesWithTables = Object.values(input.contract.storage.namespaces).filter(
    (ns) => Object.keys(ns.entries.table ?? {}).length > 0,
  );
  return {
    issues,
    notices: views.notices,
    resolveControlPolicy: (issue) => resolveControlPolicy(issue, input.contract),
    namespacePairs: namespacesWithTables.map(() => ({ actual })),
  };
}

export interface SqlitePlanDiff {
  /** The desired ("end") tree — resolved leaf values, incl. `codecRef`, on every column. */
  readonly expected: SqlSchemaIR;
  /** The live ("start") tree. */
  readonly actual: SqlSchemaIR;
  /** What differs in everything but the views. */
  readonly issues: readonly SchemaDiffIssue[];
  /** What differs in the views, which no plan creates, changes or drops. */
  readonly viewIssues: readonly SchemaDiffIssue[];
}

/**
 * The SQLite planner's diff input: the same tree-building
 * `diffSqliteSchema` uses (FK nodes born flat). One differ
 * drives both verify and plan over the trees as derived; this is the plan-side
 * derivation — column DDL resolves from each expected column's `codecRef` at
 * plan time (`column-ddl-rendering.ts`), so no separate render stamping happens here.
 */
export function buildSqlitePlanDiff(input: {
  readonly contract: Contract<SqlStorage>;
  readonly actualSchema: SqlSchemaIRNode;
  readonly frameworkComponents: ReadonlyArray<TargetBoundComponentDescriptor<'sql', string>>;
}): SqlitePlanDiff {
  const types = sqlTypeLookupsOf(input.frameworkComponents);
  const expected = sqliteContractToSchema(input.contract, types);
  // The differ dispatches polymorphically (`.isEqualTo()` / `.children()`), so
  // the actual tree must be genuine `SqlSchemaIR`/`SqlTableIR`/`SqlColumnIR`
  // instances, not plain data shaped like them. `new SqlSchemaIR(...)`
  // normalizes either input uniformly (an already-real tree passes through
  // untouched — its nested values are already instances) and is a no-op
  // rebuild in the common (real-instance) case, so this is always safe to run.
  const { actual } = sqliteViewTypes(expected, sqliteActualSchema(input.actualSchema));
  const issues = withSqliteViewAdvice(diffSchemas(expected, actual));
  return {
    expected,
    actual,
    issues: issues.filter((issue) => !isViewIssue(issue)),
    viewIssues: issues.filter(isViewIssue),
  };
}

/** The schema a plan starts from as a `SqlSchemaIR`, its table and column names taken from their keys. */
export function sqliteActualSchema(actualSchema: SqlSchemaIRNode): SqlSchemaIR {
  return new SqlSchemaIR(withRecordKeyNames(actualSchema));
}

/**
 * Every schema-tree builder in this codebase derives a table's / column's
 * `name` from the record key it's stored under (`contractToSchemaIR`,
 * the SQLite introspection adapter) rather than trusting a redundant
 * embedded field — the record key IS the identity. Mirrors that discipline
 * for the actual/live tree before construction, so `SqlTableIR.id` /
 * `SqlColumnIR.id` (both derived from `.name`) are always correct without
 * requiring every caller to duplicate the key onto the value. A no-op for a
 * tree that already carries matching names (the real introspection adapter
 * always does).
 */
function withRecordKeyNames(actualSchema: SqlSchemaIRNode): SqlSchemaIRInput {
  const raw = blindCast<
    {
      readonly tables?: Readonly<Record<string, unknown>>;
      readonly views?: SqlSchemaIRInput['views'];
      readonly databaseVersionText?: string | undefined;
      readonly derivedFrom?: 'contract';
    },
    'the SQLite introspection adapter always produces a flat, tables-keyed root'
  >(actualSchema);
  const tables: Record<string, SqlTableIRInput> = {};
  for (const [tableName, table] of Object.entries(raw.tables ?? {})) {
    const rawTable = blindCast<
      Omit<SqlTableIRInput, 'name' | 'columns'>,
      'every table value in a tables record is SqlTableIR(Input)-shaped'
    >(table);
    const columns: Record<string, SqlColumnIR | SqlColumnIRInput> = {};
    for (const [columnName, column] of Object.entries(
      blindCast<
        { readonly columns?: Readonly<Record<string, unknown>> },
        'every SqlTableIR(Input) carries a columns record keyed by column name'
      >(table).columns ?? {},
    )) {
      columns[columnName] =
        column instanceof SqlColumnIR
          ? column.name === columnName
            ? column
            : column.withName(columnName)
          : {
              ...blindCast<
                SqlColumnIRInput,
                'every column value in a columns record is SqlColumnIR(Input)-shaped'
              >(column),
              name: columnName,
            };
    }
    tables[tableName] = {
      ...rawTable,
      name: tableName,
      columns,
      foreignKeys: rawTable.foreignKeys ?? [],
      uniques: rawTable.uniques ?? [],
      indexes: rawTable.indexes ?? [],
    };
  }
  return {
    tables,
    ...ifDefined('views', raw.views),
    databaseVersionText: raw.databaseVersionText,
    ...ifDefined('derivedFrom', raw.derivedFrom),
  };
}
