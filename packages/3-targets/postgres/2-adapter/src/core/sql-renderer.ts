import { isPlainRecord } from '@internal/contract/is-plain-record';
import type { JsonValue } from '@internal/contract/types';
import type { CodecRef, DataTypeLookup } from '@internal/framework-components/codec';
import { dataTypeParams } from '@internal/framework-components/codec';
import { runtimeError } from '@internal/framework-components/runtime';
import { capabilityUnavailableMessage } from '@internal/sql-contract/capability-messages';
import {
  nameIsCatalogText,
  sqlBaseName,
  sqlDataTypeOfCodec,
} from '@internal/sql-contract/data-type';
import {
  type AggregateExpr,
  type AnyExpression,
  type AnyFromSource,
  type AnyJsonValueProjection,
  type AnyParamRef,
  type AnyQueryAst,
  type BinaryExpr,
  type CaseExpr,
  type CastExpr,
  type ColumnRef,
  type CommonTableExpression,
  collectOrderedParamRefs,
  type DeleteAst,
  type FunctionCallExpr,
  type InsertAst,
  type InsertValue,
  isMembershipInArray,
  type JoinAst,
  type JoinOnExpr,
  type JsonArrayAggExpr,
  type JsonObjectExpr,
  type JsonValueProjectionVisitor,
  type ListExpression,
  LiteralExpr,
  type LockingClause,
  type LockStrength,
  type LockWaitPolicy,
  type LoweredParam,
  lockOptionCapabilities,
  lockStrengthCapabilities,
  type NullCheckExpr,
  type OperationExpr,
  type OrderByItem,
  type ProjectionExpr,
  type ProjectionItem,
  type RawExpr,
  type RawQueryAst,
  type SelectAst,
  type SubqueryExpr,
  type TableSource,
  type UpdateAst,
  type WindowFuncExpr,
} from '@internal/sql-relational-core/ast';
import type { PostgresCodecDescriptorRegistry } from '@internal/target-postgres/codec-descriptor';
import {
  pgBit,
  pgBool,
  pgChar,
  pgFloat4,
  pgFloat8,
  pgInt2,
  pgInt4,
  pgInt8,
  pgInterval,
  pgMoney,
  pgNumeric,
  pgText,
  pgTime,
  pgTimestamp,
  pgTimestamptz,
  pgTimetz,
  pgVarbit,
  pgVarchar,
} from '@internal/target-postgres/data-types';
import { quoteIdentifier } from '@internal/target-postgres/sql-identifiers';
import { escapeLiteral } from '@internal/target-postgres/sql-literals';
import { isDate } from '@internal/type-implementations/date';
import { ifDefined } from '@internal/utils/defined';
import { assertNever, InvariantError } from '@internal/utils/invariant-error';
import { adapterError } from './adapter-errors';
import type { PostgresContract } from './types';

/**
 * Data types whose unknown-OID parameter inference is reliable in arbitrary expression positions. A parameter whose codec represents one of these is emitted as plain `$N`; everything else (including `pg/json`, `pg/jsonb`, extension types like `pgvector/vector`, and enums) is emitted as `$N::<base name>` so the planner picks an unambiguous overload.
 *
 * `pg/json` / `pg/jsonb` are intentionally excluded: their operator overloads make context inference unreliable in expression positions (e.g. `$1 -> 'key'` is ambiguous between the two).
 */
const POSTGRES_INFERRABLE_DATA_TYPES: ReadonlySet<string> = new Set([
  pgInt2.id,
  pgInt4.id,
  pgInt8.id,
  pgFloat4.id,
  pgFloat8.id,
  pgNumeric.id,
  pgBool.id,
  pgText.id,
  pgChar.id,
  pgVarchar.id,
  pgTimestamp.id,
  pgTimestamptz.id,
  pgTime.id,
  pgTimetz.id,
  pgInterval.id,
  pgBit.id,
  pgVarbit.id,
]);

/**
 * Data types whose parameter PostgreSQL first reads as another type, because their own input function depends on a session setting. `money` input reads the decimal point and thousands separator of `lc_monetary`, so `12.50` is 1250.00 under `de_DE`; converting `numeric` to `money` reads no separators.
 */
const POSTGRES_PARAMETER_READ_AS: ReadonlyMap<string, string> = new Map([
  [pgMoney.id, sqlBaseName(pgNumeric, {})],
]);

/**
 * Cast names for data types whose base name means a length of one: `character` is `character(1)` and `bit` is `bit(1)`, so `$1::character` would truncate the value. These names carry no length.
 */
const POSTGRES_LENGTHLESS_CAST_NAMES: ReadonlyMap<string, string> = new Map([
  [pgChar.id, 'bpchar'],
  [pgBit.id, 'varbit'],
]);

/**
 * A parameter's cast names its data type's base name, which leaves out its parameters: an explicit
 * cast to `varchar(n)` truncates and to `numeric(p,s)` rounds. A data type whose name is its catalog
 * text has no base name, so its parameter is never cast, in any position, and the column's own input
 * function reads the value.
 */
function renderTypedParam(
  index: number,
  codecId: string | undefined,
  types: RenderTypes,
  many?: boolean,
  typeParams?: JsonValue,
  forceCast = false,
): string {
  if (codecId === undefined) {
    return `$${index}`;
  }
  const descriptor = types.codecDescriptorRegistry.descriptorFor(codecId);
  if (descriptor === undefined) {
    throw adapterError(
      'RUNTIME.PARAM_REF_MISSING_CODEC',
      `Postgres lowering: ParamRef carries codecId "${codecId}" but the ` +
        'validated PostgreSQL codec registry has no entry for it. This usually indicates ' +
        'a missing extension pack in the runtime stack — register the pack ' +
        'that contributes this codec (e.g. `extensions: [pgvectorRuntime]`), ' +
        'or use the codec directly from `@internal/target-postgres/codecs` ' +
        "if it's a builtin.",
      { meta: { codecId } },
    );
  }
  const dataType = sqlDataTypeOfCodec(codecId, {
    codecLookup: types.codecDescriptorRegistry,
    dataTypeLookup: types.dataTypeLookup,
  });
  if (nameIsCatalogText(dataType)) return `$${index}`;
  const arraySuffix = many ? '[]' : '';
  if (forceCast || !POSTGRES_INFERRABLE_DATA_TYPES.has(dataType.id) || many) {
    const params = isPlainRecord(typeParams) ? typeParams : undefined;
    const baseName =
      POSTGRES_LENGTHLESS_CAST_NAMES.get(dataType.id) ??
      sqlBaseName(dataType, dataTypeParams(dataType, params));
    const readAs = POSTGRES_PARAMETER_READ_AS.get(dataType.id);
    const readAsCast = readAs === undefined ? '' : `::${readAs}${arraySuffix}`;
    return `$${index}${readAsCast}::${baseName}${arraySuffix}`;
  }
  return `$${index}`;
}

function unreachableKind(value: never): string {
  const candidate: unknown = value;
  if (
    typeof candidate === 'object' &&
    candidate !== null &&
    'kind' in candidate &&
    typeof candidate.kind === 'string'
  ) {
    return candidate.kind;
  }
  return 'unknown';
}

/**
 * Per-render carrier threaded through every helper. Bundles the param-index map (for `$N` numbering) and the assembled-stack target descriptor registry (for cast policy at the `renderTypedParam` chokepoint). Carrying both on a single value keeps helper signatures stable.
 */
interface ParamIndexMap {
  readonly indexMap: Map<AnyParamRef, number>;
  readonly types: RenderTypes;
  readonly contract: PostgresContract;
}

interface RenderTypes {
  readonly codecDescriptorRegistry: PostgresCodecDescriptorRegistry;
  readonly dataTypeLookup: DataTypeLookup;
}

/**
 * Render a SQL query AST to a Postgres-flavored `{ sql, params }` payload.
 *
 * Shared between the runtime (`PostgresAdapterImpl.lower`) and control (`PostgresControlAdapter.lower`) entrypoints so emit-time and run-time paths produce byte-identical output for the same AST.
 */
export function renderLoweredSql(
  ast: AnyQueryAst,
  contract: PostgresContract,
  codecDescriptorRegistry: PostgresCodecDescriptorRegistry,
  dataTypeLookup: DataTypeLookup,
): { readonly sql: string; readonly params: readonly LoweredParam[] } {
  const orderedRefs = collectOrderedParamRefs(ast);
  const indexMap = new Map<AnyParamRef, number>();
  const params: LoweredParam[] = orderedRefs.map((ref, i) => {
    indexMap.set(ref, i + 1);
    return ref.kind === 'prepared-param-ref'
      ? { kind: 'bind', name: ref.name }
      : { kind: 'literal', value: ref.value };
  });
  const pim: ParamIndexMap = {
    indexMap,
    types: { codecDescriptorRegistry, dataTypeLookup },
    contract,
  };

  const node = ast;
  let sql: string;
  switch (node.kind) {
    case 'select':
      sql = renderSelect(node, contract, pim);
      break;
    case 'insert':
      sql = renderInsert(node, contract, pim);
      break;
    case 'update':
      sql = renderUpdate(node, contract, pim);
      break;
    case 'delete':
      sql = renderDelete(node, contract, pim);
      break;
    case 'raw-query':
      sql = renderParts(node.parts, contract, pim);
      break;
    // v8 ignore next 4
    default:
      assertNever(node, `Unsupported AST node kind: ${unreachableKind(node)}`);
  }

  return Object.freeze({ sql, params: Object.freeze(params) });
}

function renderLimitOffset(
  keyword: 'LIMIT' | 'OFFSET',
  value: SelectAst['limit'] | SelectAst['offset'],
  contract: PostgresContract,
  pim: ParamIndexMap,
): string {
  if (value === undefined) return '';
  if (typeof value === 'number') return `${keyword} ${value}`;
  return `${keyword} ${renderExpr(value, contract, pim)}`;
}

function renderSelect(ast: SelectAst, contract: PostgresContract, pim: ParamIndexMap): string {
  const selectClause = `SELECT ${renderDistinctPrefix(ast.distinct, ast.distinctOn, contract, pim)}${renderProjection(
    ast.projection,
    contract,
    pim,
  )}`;
  const fromClause = ast.from !== undefined ? `FROM ${renderSource(ast.from, contract, pim)}` : '';

  const joinsClause = ast.joins?.length
    ? ast.joins.map((join) => renderJoin(join, contract, pim)).join(' ')
    : '';

  const whereClause = ast.where ? `WHERE ${renderWhere(ast.where, contract, pim)}` : '';
  const groupByClause = ast.groupBy?.length
    ? `GROUP BY ${ast.groupBy.map((expr) => renderExpr(expr, contract, pim)).join(', ')}`
    : '';
  const havingClause = ast.having ? `HAVING ${renderWhere(ast.having, contract, pim)}` : '';
  const orderClause = ast.orderBy?.length
    ? `ORDER BY ${renderOrderByItems(ast.orderBy, contract, pim)}`
    : '';
  const limitClause = renderLimitOffset('LIMIT', ast.limit, contract, pim);
  const offsetClause = renderLimitOffset('OFFSET', ast.offset, contract, pim);
  const lockingClause = (ast.locking ?? [])
    .map((clause) => renderLockingClause(clause, pim.contract.requiredCapabilities))
    .join(' ');

  const withClause = ast.commonTableExpressions
    ? `WITH ${ast.commonTableExpressions.map((expression) => renderCommonTableExpression(expression, contract, pim)).join(', ')}`
    : '';

  const clauses = [
    withClause,
    selectClause,
    fromClause,
    joinsClause,
    whereClause,
    groupByClause,
    havingClause,
    orderClause,
    limitClause,
    offsetClause,
    lockingClause,
  ]
    .filter((part) => part.length > 0)
    .join(' ');
  return clauses.trim();
}

function lockStrengthKeyword(strength: LockStrength): string {
  switch (strength) {
    case 'forUpdate':
      return 'FOR UPDATE';
    case 'forNoKeyUpdate':
      return 'FOR NO KEY UPDATE';
    case 'forShare':
      return 'FOR SHARE';
    case 'forKeyShare':
      return 'FOR KEY SHARE';
    default:
      return assertNever(strength, `Unsupported lock strength: ${String(strength)}`);
  }
}

function lockWaitPolicyKeyword(waitPolicy: LockWaitPolicy): string {
  switch (waitPolicy) {
    case 'nowait':
      return 'NOWAIT';
    case 'skipLocked':
      return 'SKIP LOCKED';
    default:
      return assertNever(waitPolicy, `Unsupported lock wait policy: ${String(waitPolicy)}`);
  }
}

function requireCapability(capabilities: readonly string[], capability: string): void {
  if (!capabilities.includes(capability)) {
    throw adapterError(
      'RUNTIME.AST_UNSUPPORTED',
      capabilityUnavailableMessage('This locking clause', [capability]),
      { meta: { target: 'postgres', feature: 'locking-clause', capability } },
    );
  }
}

function renderLockingClause(clause: LockingClause, capabilities: readonly string[]): string {
  requireCapability(capabilities, lockStrengthCapabilities[clause.strength]);
  const parts = [lockStrengthKeyword(clause.strength)];
  if (clause.of !== undefined) {
    requireCapability(capabilities, lockOptionCapabilities.of);
    parts.push(`OF ${clause.of.map((name) => quoteIdentifier(name)).join(', ')}`);
  }
  if (clause.waitPolicy !== undefined) {
    requireCapability(capabilities, lockOptionCapabilities[clause.waitPolicy]);
    parts.push(lockWaitPolicyKeyword(clause.waitPolicy));
  }
  return parts.join(' ');
}

function renderCommonTableExpression(
  { name, query, expectFewRows }: CommonTableExpression,
  contract: PostgresContract,
  pim: ParamIndexMap,
): string {
  const rows = renderSelect(query, contract, pim);
  const body = expectFewRows ? renderThroughArrays(rows, query) : rows;
  return `${quoteIdentifier(name)} AS MATERIALIZED (${body})`;
}

/** Reads the rows through one array for each column, because PostgreSQL expects ten rows from such an array, whatever it contains. */
function renderThroughArrays(rows: string, { projection }: SelectAst): string {
  const columns = projection.map(({ alias }) => quoteIdentifier(alias));
  const names = columns.join(', ');
  if (columns.length === 1) return `SELECT * FROM unnest(ARRAY(${rows})) AS "a"(${names})`;
  // Every array reads the one materialized result, so that their elements stand in the same order.
  const arrays = columns.map((column) => `ARRAY(SELECT ${column} FROM "r")`).join(', ');
  return `WITH "r" AS MATERIALIZED (${rows}) SELECT * FROM unnest(${arrays}) AS "a"(${names})`;
}

function renderProjection(
  projection: ReadonlyArray<ProjectionItem>,
  contract: PostgresContract,
  pim: ParamIndexMap,
): string {
  return projection
    .map((item) => {
      const alias = quoteIdentifier(item.alias);
      if (item.expr.kind === 'literal') {
        return `${renderLiteral(item.expr)} AS ${alias}`;
      }
      if (item.expr.kind === 'prepared-param-ref') {
        return `${renderParamRef(item.expr, pim, true)} AS ${alias}`;
      }
      return `${renderExpr(item.expr, contract, pim)} AS ${alias}`;
    })
    .join(', ');
}

function renderReturning(
  items: ReadonlyArray<ProjectionItem>,
  contract: PostgresContract,
  pim: ParamIndexMap,
): string {
  return items
    .map((item) => {
      if (item.expr.kind === 'column-ref') {
        const rendered = renderColumn(item.expr);
        return item.expr.column === item.alias
          ? rendered
          : `${rendered} AS ${quoteIdentifier(item.alias)}`;
      }
      if (item.expr.kind === 'literal') {
        return `${renderLiteral(item.expr)} AS ${quoteIdentifier(item.alias)}`;
      }
      return `${renderExpr(item.expr, contract, pim)} AS ${quoteIdentifier(item.alias)}`;
    })
    .join(', ');
}

function renderDistinctPrefix(
  distinct: true | undefined,
  distinctOn: ReadonlyArray<AnyExpression> | undefined,
  contract: PostgresContract,
  pim: ParamIndexMap,
): string {
  if (distinctOn && distinctOn.length > 0) {
    const rendered = distinctOn.map((expr) => renderExpr(expr, contract, pim)).join(', ');
    return `DISTINCT ON (${rendered}) `;
  }
  if (distinct) {
    return 'DISTINCT ';
  }
  return '';
}

function hasExplicitSchema(
  table: Pick<TableSource, 'name' | 'namespaceId'>,
): table is Pick<TableSource, 'name' | 'namespaceId'> & { readonly schema: string } {
  return 'schema' in table && typeof table.schema === 'string';
}

function qualifyTableFromNamespaceCoordinate(
  table: Pick<TableSource, 'name' | 'namespaceId'>,
  contract: PostgresContract,
): string {
  if (hasExplicitSchema(table)) {
    return `${quoteIdentifier(table.schema)}.${quoteIdentifier(table.name)}`;
  }
  if (table.namespaceId === undefined) {
    return quoteIdentifier(table.name);
  }
  const namespace = contract.storage.namespaces[table.namespaceId];
  if (namespace === undefined) {
    throw adapterError(
      'RUNTIME.NAMESPACE_UNKNOWN',
      `Table "${table.name}" references namespace "${table.namespaceId}" which is not present as a Postgres schema on the contract`,
      { meta: { table: table.name, namespaceId: table.namespaceId, reason: 'not-present' } },
    );
  }
  const qualifyTable = namespace.qualifyTable;
  if (qualifyTable === undefined) {
    throw adapterError(
      'RUNTIME.NAMESPACE_UNKNOWN',
      `Table "${table.name}" references namespace "${table.namespaceId}" which is not materialised as a Postgres schema on the contract`,
      { meta: { table: table.name, namespaceId: table.namespaceId, reason: 'not-materialised' } },
    );
  }
  return qualifyTable.call(namespace, table.name);
}

function renderTableSource(source: TableSource, contract: PostgresContract): string {
  const qualified = qualifyTableFromNamespaceCoordinate(source, contract);
  if (!source.alias) {
    return qualified;
  }
  return `${qualified} AS ${quoteIdentifier(source.alias)}`;
}

function renderSource(
  source: AnyFromSource,
  contract: PostgresContract,
  pim: ParamIndexMap,
): string {
  const node = source;
  switch (node.kind) {
    case 'table-source':
      return renderTableSource(node, contract);
    case 'derived-table-source':
      return `(${renderSelect(node.query, contract, pim)}) AS ${quoteIdentifier(node.alias)}`;
    case 'function-source': {
      const args = node.args.map((arg) => renderExpr(arg, contract, pim)).join(', ');
      const call = `${node.fn}(${args})`;
      const ordinality = node.ordinality ? ' WITH ORDINALITY' : '';
      const alias = node.alias === undefined ? '' : ` AS ${quoteIdentifier(node.alias)}`;
      const columnAliases =
        node.columnAliases === undefined
          ? ''
          : `(${node.columnAliases.map((column) => quoteIdentifier(column)).join(', ')})`;
      return `${call}${ordinality}${alias}${columnAliases}`;
    }
    // v8 ignore next 4
    default:
      assertNever(node, `Unsupported source node kind: ${unreachableKind(node)}`);
  }
}

function assertSubqueryColumns(query: SelectAst, columns: number): void {
  if (query.projection.length !== columns) {
    throw adapterError(
      'RUNTIME.AST_INVALID',
      columns === 1
        ? 'Subquery expressions must project exactly one column'
        : `A subquery compared with a row value of ${columns} columns must project ${columns} columns`,
      { meta: { node: 'subquery-expr' } },
    );
  }
}

function renderSubqueryExpr(
  expr: SubqueryExpr,
  contract: PostgresContract,
  pim: ParamIndexMap,
  columns = 1,
): string {
  assertSubqueryColumns(expr.query, columns);
  return `(${renderSelect(expr.query, contract, pim)})`;
}

function renderWhere(expr: AnyExpression, contract: PostgresContract, pim: ParamIndexMap): string {
  return renderExpr(expr, contract, pim);
}

function renderNullCheck(
  expr: NullCheckExpr,
  contract: PostgresContract,
  pim: ParamIndexMap,
): string {
  const rendered = renderExpr(expr.expr, contract, pim);
  const renderedExpr =
    isAtomicExpressionKind(expr.expr.kind) || isArithmetic(expr.expr) ? rendered : `(${rendered})`;
  return expr.isNull ? `${renderedExpr} IS NULL` : `${renderedExpr} IS NOT NULL`;
}

/**
 * Atomic expression kinds whose rendered SQL is already self-delimited (a column reference, parameter, literal, function call, aggregate, etc.) and therefore does not need surrounding parentheses when used as the left operand of a postfix predicate like `IS NULL` or `IS NOT NULL`, or as either operand of a binary infix operator.
 *
 * Anything not in this set is treated as composite (binary, AND/OR/NOT, EXISTS, nested IS NULL, subqueries, operation templates) and gets wrapped to preserve grouping.
 */
function isAtomicExpressionKind(kind: AnyExpression['kind']): boolean {
  switch (kind) {
    case 'column-ref':
    case 'identifier-ref':
    case 'param-ref':
    case 'prepared-param-ref':
    case 'literal':
    case 'aggregate':
    case 'window-func':
    case 'function-call':
    case 'cast':
    case 'case':
    case 'json-object':
    case 'json-array-agg':
    case 'list':
      return true;
    case 'subquery':
    case 'operation':
    case 'binary':
    case 'and':
    case 'or':
    case 'exists':
    case 'null-check':
    case 'not':
    case 'raw-expr':
      return false;
  }
}

/** Predicates that bind looser than a comparison, so an operand of one kind is grouped. `AND` and `OR` render their own parentheses. */
const PREDICATE_KINDS: ReadonlySet<AnyExpression['kind']> = new Set([
  'binary',
  'not',
  'null-check',
  'exists',
]);

/** A comparison's left operand, grouped when it is a predicate, an operation or a subquery. */
function groupedLeftOperand(node: AnyExpression, rendered: string): string {
  if (isArithmetic(node)) return rendered;
  return PREDICATE_KINDS.has(node.kind) || node.kind === 'operation' || node.kind === 'subquery'
    ? `(${rendered})`
    : rendered;
}

/** A comparison's right operand, grouped when it is a predicate. Operations and raw SQL render as written: every operation the targets ship binds tighter than a comparison, and grouping one would change migration SQL already stored in users' projects. */
function groupedRightOperand(node: AnyExpression, rendered: string): string {
  if (isArithmetic(node)) return rendered;
  return PREDICATE_KINDS.has(node.kind) ? `(${rendered})` : rendered;
}

const ARITHMETIC_OPERATORS: Readonly<Record<string, string>> = {
  add: '+',
  subtract: '-',
  multiply: '*',
  divide: '/',
};

const COMPARISON_OPERATORS: Readonly<Record<string, string>> = {
  eq: '=',
  neq: '!=',
  isNotDistinctFrom: 'IS NOT DISTINCT FROM',
  isDistinctFrom: 'IS DISTINCT FROM',
  gt: '>',
  lt: '<',
  gte: '>=',
  lte: '<=',
  like: 'LIKE',
  in: 'IN',
  notIn: 'NOT IN',
};

function isArithmetic(node: AnyExpression): boolean {
  return node.kind === 'binary' && Object.hasOwn(ARITHMETIC_OPERATORS, node.op);
}

function arithmeticOperand(
  node: AnyExpression,
  contract: PostgresContract,
  pim: ParamIndexMap,
): string {
  if (node.kind === 'param-ref' || node.kind === 'prepared-param-ref') {
    return renderParamRef(node, pim, true);
  }
  const rendered = renderExpr(node, contract, pim);
  return node.kind === 'operation' || node.kind === 'raw-expr' ? `(${rendered})` : rendered;
}

function renderListOperandMembership(
  expr: BinaryExpr,
  contract: PostgresContract,
  pim: ParamIndexMap,
): string {
  if (expr.left.kind === 'list') {
    throw adapterError(
      'RUNTIME.AST_UNSUPPORTED',
      'A row value cannot be tested for membership in a list expression: `in` and `notIn` take a list expression only with a single value on the left.',
      { meta: { target: 'postgres', feature: 'row-membership-in-array' } },
    );
  }
  const left = renderExpr(expr.left, contract, pim);
  const leftRendered = groupedLeftOperand(expr.left, left);
  const right = renderExpr(expr.right, contract, pim);
  return expr.op === 'in' ? `${leftRendered} = ANY(${right})` : `${leftRendered} <> ALL(${right})`;
}

function renderBinary(expr: BinaryExpr, contract: PostgresContract, pim: ParamIndexMap): string {
  if (expr.right.kind === 'list' && expr.right.values.length === 0) {
    if (expr.op === 'in') {
      return 'FALSE';
    }
    if (expr.op === 'notIn') {
      return 'TRUE';
    }
  }
  if (isMembershipInArray(expr)) {
    return renderListOperandMembership(expr, contract, pim);
  }
  const { op } = expr;
  const arithmeticToken = Object.hasOwn(ARITHMETIC_OPERATORS, op)
    ? ARITHMETIC_OPERATORS[op]
    : undefined;
  if (arithmeticToken !== undefined) {
    return `(${arithmeticOperand(expr.left, contract, pim)} ${arithmeticToken} ${arithmeticOperand(expr.right, contract, pim)})`;
  }
  const token = Object.hasOwn(COMPARISON_OPERATORS, op) ? COMPARISON_OPERATORS[op] : undefined;
  if (token === undefined) {
    throw adapterError(
      'RUNTIME.AST_UNSUPPORTED',
      `Postgres has no SQL operator for the binary operator "${op}", so the expression cannot be rendered`,
      { meta: { target: 'postgres', feature: 'binary-operator', operator: op } },
    );
  }

  const leftExpr = expr.left;
  const left = renderExpr(leftExpr, contract, pim);
  const leftRendered = groupedLeftOperand(leftExpr, left);

  const rightNode = expr.right;
  let right: string;
  switch (rightNode.kind) {
    case 'list':
      right = renderListLiteral(rightNode, contract, pim);
      break;
    case 'subquery':
      right = renderSubqueryExpr(
        rightNode,
        contract,
        pim,
        leftExpr.kind === 'list' ? leftExpr.values.length : 1,
      );
      break;
    case 'literal':
      right = renderLiteral(rightNode);
      break;
    case 'column-ref':
      right = renderColumn(rightNode);
      break;
    case 'param-ref':
    case 'prepared-param-ref':
      right = renderParamRef(rightNode, pim);
      break;
    default: {
      const rendered = renderExpr(rightNode, contract, pim);
      right = groupedRightOperand(rightNode, rendered);
      break;
    }
  }

  return `${leftRendered} ${token} ${right}`;
}

function renderListLiteral(
  expr: ListExpression,
  contract: PostgresContract,
  pim: ParamIndexMap,
): string {
  if (expr.values.length === 0) {
    return '(NULL)';
  }
  const values = expr.values
    .map((v) => {
      if (v.kind === 'param-ref' || v.kind === 'prepared-param-ref') {
        return renderParamRef(v, pim);
      }
      if (v.kind === 'literal') return renderLiteral(v);
      return renderExpr(v, contract, pim);
    })
    .join(', ');
  return `(${values})`;
}

function renderColumn(ref: ColumnRef): string {
  if (ref.table === 'excluded') {
    return `excluded.${quoteIdentifier(ref.column)}`;
  }
  return `${quoteIdentifier(ref.table)}.${quoteIdentifier(ref.column)}`;
}

function renderAggregateExpr(
  expr: AggregateExpr,
  contract: PostgresContract,
  pim: ParamIndexMap,
): string {
  const fn = expr.fn.toUpperCase();
  if (!expr.expr) {
    return `${fn}(*)`;
  }
  return `${fn}(${renderExpr(expr.expr, contract, pim)})`;
}

function renderWindowFuncExpr(
  expr: WindowFuncExpr,
  contract: PostgresContract,
  pim: ParamIndexMap,
): string {
  const fn = expr.fn.toUpperCase();
  const args = expr.args.map((arg) => renderExpr(arg, contract, pim)).join(', ');
  const partitionClause =
    expr.partitionBy && expr.partitionBy.length > 0
      ? `PARTITION BY ${expr.partitionBy.map((e) => renderExpr(e, contract, pim)).join(', ')}`
      : '';
  const orderClause =
    expr.orderBy && expr.orderBy.length > 0
      ? `ORDER BY ${renderOrderByItems(expr.orderBy, contract, pim)}`
      : '';
  const over = [partitionClause, orderClause].filter((part) => part.length > 0).join(' ');
  return `${fn}(${args}) OVER (${over})`;
}

function renderFunctionCallExpr(
  expr: FunctionCallExpr,
  contract: PostgresContract,
  pim: ParamIndexMap,
): string {
  const args = expr.args.map((arg) => renderExpr(arg, contract, pim)).join(', ');
  return `${expr.fn}(${args})`;
}

function renderCastExpr(expr: CastExpr, contract: PostgresContract, pim: ParamIndexMap): string {
  return `CAST(${renderExpr(expr.expr, contract, pim)} AS ${expr.targetType})`;
}

function renderCaseExpr(expr: CaseExpr, contract: PostgresContract, pim: ParamIndexMap): string {
  const branches = expr.branches
    .map(
      (branch) =>
        `WHEN ${renderExpr(branch.condition, contract, pim)} THEN ${renderExpr(branch.value, contract, pim)}`,
    )
    .join(' ');
  const elseClause =
    expr.elseExpr === undefined ? '' : ` ELSE ${renderExpr(expr.elseExpr, contract, pim)}`;
  return `CASE ${branches}${elseClause} END`;
}

function renderJsonValueProjection(
  projection: AnyJsonValueProjection,
  contract: PostgresContract,
  pim: ParamIndexMap,
): string {
  const visitor: JsonValueProjectionVisitor<string> = {
    // The codec's descriptor owns the expression that turns a stored value
    // into its canonical JSON — a cast, a function call, or the array lift,
    // chosen on `ref.many` inside `projectJson`.
    codec: ({ value, codec }) =>
      renderExpr(projectJsonThroughCodec(value, codec, pim), contract, pim),
    native: ({ value }) => renderExpr(value, contract, pim),
    // PostgreSQL carries a JSON value's type with it, so a document nested
    // into an enclosing document stays a document without help.
    document: ({ value }) => renderExpr(value, contract, pim),
  };
  return projection.accept(visitor);
}

function projectJsonThroughCodec(
  value: ProjectionExpr,
  codec: CodecRef,
  pim: ParamIndexMap,
): ProjectionExpr {
  const descriptor = pim.types.codecDescriptorRegistry.descriptorFor(codec.codecId);
  if (descriptor === undefined) {
    throw adapterError(
      'RUNTIME.PARAM_REF_MISSING_CODEC',
      `Postgres lowering: a JSON projection carries codecId "${codec.codecId}" but the ` +
        'validated PostgreSQL codec registry has no entry for it. This usually indicates ' +
        'a missing extension pack in the runtime stack — register the pack ' +
        'that contributes this codec (e.g. `extensions: [pgvectorRuntime]`), ' +
        'or use the codec directly from `@internal/target-postgres/codecs` ' +
        "if it's a builtin.",
      { meta: { codecId: codec.codecId } },
    );
  }
  return descriptor.projectJson(value, codec);
}

// A PostgreSQL function takes at most 100 arguments, two per entry. A wider object joins the members of several calls as text, which keeps the entries in order; merging jsonb would sort the keys.
const JSON_BUILD_OBJECT_MAX_ENTRIES = 50;

function renderJsonObjectExpr(
  expr: JsonObjectExpr,
  contract: PostgresContract,
  pim: ParamIndexMap,
): string {
  const pairs = expr.entries.map((entry) => {
    const key = `'${escapeLiteral(entry.key)}'`;
    return `${key}, ${renderJsonValueProjection(entry.value, contract, pim)}`;
  });
  if (pairs.length <= JSON_BUILD_OBJECT_MAX_ENTRIES) {
    return `json_build_object(${pairs.join(', ')})`;
  }
  const members: string[] = [];
  for (let start = 0; start < pairs.length; start += JSON_BUILD_OBJECT_MAX_ENTRIES) {
    const chunk = pairs.slice(start, start + JSON_BUILD_OBJECT_MAX_ENTRIES);
    members.push(`left(substr(json_build_object(${chunk.join(', ')})::text, 2), -1)`);
  }
  return `('{' || ${members.join(" || ', ' || ")} || '}')::json`;
}

function renderOrderByItems(
  items: ReadonlyArray<OrderByItem>,
  contract: PostgresContract,
  pim: ParamIndexMap,
): string {
  return items
    .map(
      (item) =>
        `${renderExpr(item.expr, contract, pim)}${ORDER_DIRECTION_SQL[item.dir]}${renderNullsPlacement(item)}`,
    )
    .join(', ');
}

const ORDER_DIRECTION_SQL: Readonly<Record<OrderByItem['dir'], string>> = {
  asc: ' ASC',
  desc: ' DESC',
};

const ORDER_NULLS_SQL: Readonly<Record<NonNullable<OrderByItem['nulls']>, string>> = {
  first: ' NULLS FIRST',
  last: ' NULLS LAST',
};

function renderNullsPlacement(item: OrderByItem): string {
  return item.nulls === undefined ? '' : ORDER_NULLS_SQL[item.nulls];
}

function renderJsonArrayAggExpr(
  expr: JsonArrayAggExpr,
  contract: PostgresContract,
  pim: ParamIndexMap,
): string {
  const aggregateOrderBy =
    expr.orderBy && expr.orderBy.length > 0
      ? ` ORDER BY ${renderOrderByItems(expr.orderBy, contract, pim)}`
      : '';
  const aggregated = `json_agg(${renderJsonValueProjection(expr.expr, contract, pim)}${aggregateOrderBy})`;
  if (expr.onEmpty === 'emptyArray') {
    return `coalesce(${aggregated}, json_build_array())`;
  }
  return aggregated;
}

function renderExpr(expr: AnyExpression, contract: PostgresContract, pim: ParamIndexMap): string {
  const node = expr;
  switch (node.kind) {
    case 'column-ref':
      return renderColumn(node);
    case 'identifier-ref':
      return quoteIdentifier(node.name);
    case 'operation':
      return renderOperation(node, contract, pim);
    case 'subquery':
      return renderSubqueryExpr(node, contract, pim);
    case 'aggregate':
      return renderAggregateExpr(node, contract, pim);
    case 'window-func':
      return renderWindowFuncExpr(node, contract, pim);
    case 'function-call':
      return renderFunctionCallExpr(node, contract, pim);
    case 'cast':
      return renderCastExpr(node, contract, pim);
    case 'case':
      return renderCaseExpr(node, contract, pim);
    case 'json-object':
      return renderJsonObjectExpr(node, contract, pim);
    case 'json-array-agg':
      return renderJsonArrayAggExpr(node, contract, pim);
    case 'binary':
      return renderBinary(node, contract, pim);
    case 'and':
      if (node.exprs.length === 0) {
        return 'TRUE';
      }
      return `(${node.exprs.map((part) => renderExpr(part, contract, pim)).join(' AND ')})`;
    case 'or':
      if (node.exprs.length === 0) {
        return 'FALSE';
      }
      return `(${node.exprs.map((part) => renderExpr(part, contract, pim)).join(' OR ')})`;
    case 'exists': {
      const notKeyword = node.notExists ? 'NOT ' : '';
      const subquery = renderSelect(node.subquery, contract, pim);
      return `${notKeyword}EXISTS (${subquery})`;
    }
    case 'null-check':
      return renderNullCheck(node, contract, pim);
    case 'not':
      return `NOT (${renderExpr(node.expr, contract, pim)})`;
    case 'param-ref':
    case 'prepared-param-ref':
      return renderParamRef(node, pim);
    case 'literal':
      return renderLiteral(node);
    case 'list':
      return renderListLiteral(node, contract, pim);
    case 'raw-expr':
      return renderRawExpr(node, contract, pim);
    // v8 ignore next 4
    default:
      assertNever(node, `Unsupported expression node kind: ${unreachableKind(node)}`);
  }
}

function renderParamRef(ref: AnyParamRef, pim: ParamIndexMap, forceCast = false): string {
  const index = pim.indexMap.get(ref);
  if (index === undefined) {
    throw new InvariantError('ParamRef not found in index map');
  }
  if (ref.kind === 'prepared-param-ref') {
    return renderTypedParam(
      index,
      ref.codec.codecId,
      pim.types,
      ref.codec.many,
      ref.codec.typeParams,
      forceCast,
    );
  }
  if (ref.codec === undefined) {
    throw runtimeError(
      'RUNTIME.PARAM_REF_MISSING_CODEC',
      'Postgres renderer: ParamRef reached lowering without a bound CodecRef. ' +
        'Every column-bound ParamRef must carry a codec under the AST-bound codec contract. ' +
        'This usually indicates a builder path that constructed a ParamRef without threading the column codec.',
      { paramIndex: index, ...ifDefined('name', ref.name) },
    );
  }
  return renderTypedParam(
    index,
    ref.codec.codecId,
    pim.types,
    ref.codec.many,
    ref.codec.typeParams,
    forceCast,
  );
}

function renderLiteral(expr: LiteralExpr): string {
  if (typeof expr.value === 'string') {
    return `'${escapeLiteral(expr.value)}'`;
  }
  if (typeof expr.value === 'number' || typeof expr.value === 'boolean') {
    return String(expr.value);
  }
  if (typeof expr.value === 'bigint') {
    return String(expr.value);
  }
  if (expr.value === null) {
    return 'NULL';
  }
  if (expr.value === undefined) {
    return 'NULL';
  }
  if (isDate(expr.value)) {
    return `'${escapeLiteral(expr.value.toISOString())}'`;
  }
  if (Array.isArray(expr.value)) {
    return `ARRAY[${expr.value.map((v: unknown) => renderLiteral(new LiteralExpr(v))).join(', ')}]`;
  }
  const json = JSON.stringify(expr.value);
  if (json === undefined) {
    return 'NULL';
  }
  return `'${escapeLiteral(json)}'`;
}

function renderOperation(
  expr: OperationExpr,
  contract: PostgresContract,
  pim: ParamIndexMap,
): string {
  const self = renderExpr(expr.self, contract, pim);
  const args = expr.args.map((arg) => {
    return renderExpr(arg, contract, pim);
  });

  // Resolve `{{self}}` and `{{argN}}` from the original template in a single pass. Doing this with sequential `String.prototype.replace` calls is unsafe: a substituted fragment can itself contain text that matches a later token (e.g. an arg literal containing the substring `{{arg1}}`), and the next iteration would corrupt it. A single regex callback never re-scans already-substituted output.
  return expr.lowering.template.replace(
    /\{\{self\}\}|\{\{arg(\d+)\}\}/g,
    (token, argIndex: string | undefined) => {
      if (token === '{{self}}') {
        return self;
      }
      const arg = args[Number(argIndex)];
      if (arg === undefined) {
        throw adapterError(
          'CONTRACT.PACK_CONTRIBUTION_INVALID',
          `Operation lowering template for "${expr.method}" referenced missing argument {{arg${argIndex}}}; template has ${args.length} arg(s)`,
          { meta: { method: expr.method } },
        );
      }
      return arg;
    },
  );
}

function renderJoin(join: JoinAst, contract: PostgresContract, pim: ParamIndexMap): string {
  const joinType = join.joinType.toUpperCase();
  const lateral = join.lateral ? 'LATERAL ' : '';
  const source = renderSource(join.source, contract, pim);
  const onClause = renderJoinOn(join.on, contract, pim);
  return `${joinType} JOIN ${lateral}${source} ON ${onClause}`;
}

function renderJoinOn(on: JoinOnExpr, contract: PostgresContract, pim: ParamIndexMap): string {
  if (on.kind === 'eq-col-join-on') {
    const left = renderColumn(on.left);
    const right = renderColumn(on.right);
    return `${left} = ${right}`;
  }
  return renderWhere(on, contract, pim);
}

function getInsertColumnOrder(
  rows: ReadonlyArray<Record<string, InsertValue>>,
  contract: PostgresContract,
  tableRef: Pick<TableSource, 'name' | 'namespaceId'>,
): string[] {
  const tableName = tableRef.name;
  const orderedColumns: string[] = [];
  const seenColumns = new Set<string>();

  for (const row of rows) {
    for (const column of Object.keys(row)) {
      if (seenColumns.has(column)) {
        continue;
      }
      seenColumns.add(column);
      orderedColumns.push(column);
    }
  }

  if (orderedColumns.length > 0) {
    return orderedColumns;
  }

  let table: { columns: Readonly<Record<string, unknown>> } | undefined;
  if (tableRef.namespaceId !== undefined) {
    const ns = contract.storage.namespaces[tableRef.namespaceId];
    table = ns !== undefined ? ns.entries.table?.[tableName] : undefined;
  }
  if (table === undefined) {
    for (const ns of Object.values(contract.storage.namespaces)) {
      const found = ns.entries.table?.[tableName];
      if (found !== undefined) {
        table = found;
        break;
      }
    }
  }
  if (!table) {
    throw adapterError(
      'RUNTIME.AST_INVALID',
      `INSERT target table not found in contract storage: ${tableName}`,
      { meta: { node: 'insert', table: tableName } },
    );
  }
  return Object.keys(table.columns);
}

function renderInsertValue(
  value: InsertValue | undefined,
  contract: PostgresContract,
  pim: ParamIndexMap,
): string {
  if (!value || value.kind === 'default-value') {
    return 'DEFAULT';
  }

  switch (value.kind) {
    case 'param-ref':
    case 'prepared-param-ref':
      return renderParamRef(value, pim);
    case 'column-ref':
      return renderColumn(value);
    case 'raw-expr':
      return renderExpr(value, contract, pim);
    // v8 ignore next 4
    default:
      assertNever(value, `Unsupported value node in INSERT: ${unreachableKind(value)}`);
  }
}

function renderInsert(ast: InsertAst, contract: PostgresContract, pim: ParamIndexMap): string {
  const table = renderTableSource(ast.table, contract);
  const rows = ast.rows;
  if (rows.length === 0) {
    throw adapterError('RUNTIME.AST_INVALID', 'INSERT requires at least one row', {
      meta: { node: 'insert' },
    });
  }
  const hasExplicitValues = rows.some((row) => Object.keys(row).length > 0);
  const insertClause = (() => {
    if (!hasExplicitValues) {
      if (rows.length === 1) {
        return `INSERT INTO ${table} DEFAULT VALUES`;
      }

      const defaultColumns = getInsertColumnOrder(rows, contract, ast.table);
      if (defaultColumns.length === 0) {
        return `INSERT INTO ${table} VALUES ${rows.map(() => '()').join(', ')}`;
      }

      const quotedColumns = defaultColumns.map((column) => quoteIdentifier(column));
      const defaultRow = `(${defaultColumns.map(() => 'DEFAULT').join(', ')})`;
      return `INSERT INTO ${table} (${quotedColumns.join(', ')}) VALUES ${rows
        .map(() => defaultRow)
        .join(', ')}`;
    }

    const columnOrder = getInsertColumnOrder(rows, contract, ast.table);
    const columns = columnOrder.map((column) => quoteIdentifier(column));
    const values = rows
      .map((row) => {
        const renderedRow = columnOrder.map((column) =>
          renderInsertValue(row[column], contract, pim),
        );
        return `(${renderedRow.join(', ')})`;
      })
      .join(', ');

    return `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${values}`;
  })();
  const onConflictClause = ast.onConflict
    ? (() => {
        const conflictColumns = ast.onConflict.columns.map((col) => quoteIdentifier(col.column));
        const target = conflictColumns.length === 0 ? '' : ` (${conflictColumns.join(', ')})`;

        const action = ast.onConflict.action;
        switch (action.kind) {
          case 'do-nothing':
            return ` ON CONFLICT${target} DO NOTHING`;
          case 'do-update-set': {
            if (conflictColumns.length === 0) {
              throw adapterError(
                'RUNTIME.AST_INVALID',
                'INSERT onConflict requires at least one conflict column',
                { meta: { node: 'insert-on-conflict' } },
              );
            }
            const updateEntries = Object.entries(action.set);
            if (updateEntries.length === 0) {
              throw adapterError(
                'RUNTIME.AST_INVALID',
                'INSERT onConflict do-update-set requires at least one assignment',
                { meta: { node: 'insert-on-conflict' } },
              );
            }
            const updates = updateEntries.map(([colName, value]) => {
              return `${quoteIdentifier(colName)} = ${renderExpr(value, contract, pim)}`;
            });
            return ` ON CONFLICT${target} DO UPDATE SET ${updates.join(', ')}`;
          }
          // v8 ignore next 4
          default:
            assertNever(action, `Unsupported onConflict action: ${unreachableKind(action)}`);
        }
      })()
    : '';
  const returningClause = ast.returning?.length
    ? ` RETURNING ${renderReturning(ast.returning, contract, pim)}`
    : '';

  return `${insertClause}${onConflictClause}${returningClause}`;
}

function renderUpdate(ast: UpdateAst, contract: PostgresContract, pim: ParamIndexMap): string {
  const table = renderTableSource(ast.table, contract);
  const setEntries = Object.entries(ast.set);
  if (setEntries.length === 0) {
    throw adapterError('RUNTIME.AST_INVALID', 'UPDATE requires at least one SET assignment', {
      meta: { node: 'update' },
    });
  }
  const setClauses = setEntries.map(([col, val]) => {
    const column = quoteIdentifier(col);
    return `${column} = ${renderExpr(val, contract, pim)}`;
  });

  const whereClause = ast.where ? ` WHERE ${renderWhere(ast.where, contract, pim)}` : '';
  const returningClause = ast.returning?.length
    ? ` RETURNING ${renderReturning(ast.returning, contract, pim)}`
    : '';

  return `UPDATE ${table} SET ${setClauses.join(', ')}${whereClause}${returningClause}`;
}

function renderDelete(ast: DeleteAst, contract: PostgresContract, pim: ParamIndexMap): string {
  const table = renderTableSource(ast.table, contract);
  const whereClause = ast.where ? ` WHERE ${renderWhere(ast.where, contract, pim)}` : '';
  const returningClause = ast.returning?.length
    ? ` RETURNING ${renderReturning(ast.returning, contract, pim)}`
    : '';

  return `DELETE FROM ${table}${whereClause}${returningClause}`;
}

function renderParts(
  parts: RawExpr['parts'] | RawQueryAst['parts'],
  contract: PostgresContract,
  pim: ParamIndexMap,
): string {
  return parts
    .map((part) => {
      if (typeof part === 'string') {
        return part;
      }
      switch (part.kind) {
        case 'select':
          return renderSelect(part, contract, pim);
        case 'insert':
          return renderInsert(part, contract, pim);
        case 'update':
          return renderUpdate(part, contract, pim);
        case 'delete':
          return renderDelete(part, contract, pim);
        default:
          return renderExpr(part, contract, pim);
      }
    })
    .join('');
}

function renderRawExpr(node: RawExpr, contract: PostgresContract, pim: ParamIndexMap): string {
  return renderParts(node.parts, contract, pim);
}
