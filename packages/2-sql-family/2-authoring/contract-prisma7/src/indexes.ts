import type { ContractSourceDiagnostic } from '@internal/config/config-types';
import type { PslSpan, ResolvedAttribute } from '@internal/psl-parser';
import {
  ArrayLiteralAst,
  BooleanLiteralExprAst,
  type ExpressionAst,
  FieldAttributeAst,
  FunctionCallAst,
  IdentifierAst,
  NumberLiteralExprAst,
  ObjectLiteralExprAst,
  PathExprAst,
  StringLiteralExprAst,
} from '@internal/psl-parser/syntax';
import type { IndexColumn } from '@internal/sql-contract/index-naming';
import type { IndexNode } from '@internal/sql-contract-ts/contract-builder';
import { clipToUtf8Bytes, utf8ByteLength } from '@internal/utils/text';
import { prisma7Diagnostic } from './diagnostics';
import type { Prisma7TargetBinding } from './target-binding';

export type IndexDirection = 'asc' | 'desc';

export type IndexWhereValue =
  | { readonly kind: 'boolean'; readonly value: boolean }
  | { readonly kind: 'number'; readonly value: string }
  | { readonly kind: 'string'; readonly value: string }
  | { readonly kind: 'null' };

export interface IndexWhereEntry {
  readonly field: string;
  /** Whether the value is written as `{ not: value }`. */
  readonly not: boolean;
  readonly value: IndexWhereValue;
}

export type IndexWhereClause =
  | { readonly kind: 'raw'; readonly sql: string }
  | { readonly kind: 'fields'; readonly entries: readonly IndexWhereEntry[] };

/** `@@index([...])`, `@@unique([...])`, `@unique`, `@@id([...])`, `@id` as Prisma 7 spells them. */
export interface IndexAttribute {
  readonly fields: readonly string[] | undefined;
  readonly directions: readonly (IndexDirection | undefined)[];
  readonly map: string | undefined;
  readonly type: string | undefined;
  readonly where?: IndexWhereClause | undefined;
  readonly span: PslSpan;
}

export function parseIndexAttribute(
  attribute: ResolvedAttribute,
  owner: string,
  sourceId: string,
  binding: Pick<Prisma7TargetBinding, 'indexTypes' | 'orderedIndexTypes'>,
  diagnostics: ContractSourceDiagnostic[],
): IndexAttribute | undefined {
  const { indexTypes, orderedIndexTypes = [] } = binding;
  const fieldLevel = attribute.node instanceof FieldAttributeAst;
  const primaryKey = attribute.name === 'id';
  const unsupported = (what: string, span: PslSpan): undefined => {
    diagnostics.push(
      prisma7Diagnostic(
        'PSL.PRISMA7_INDEX_ARGUMENT_UNSUPPORTED',
        `"${owner}": @${attribute.name} ${what}`,
        sourceId,
        span,
      ),
    );
    return undefined;
  };
  let fields: readonly string[] | undefined;
  let directions: readonly (IndexDirection | undefined)[] = [];
  let map: string | undefined;
  let type: string | undefined;
  let typeToken: string | undefined;
  let where: IndexWhereClause | undefined;
  for (const arg of attribute.args) {
    const key = arg.kind === 'positional' ? 'fields' : arg.name;
    const expression = arg.expression;
    switch (key) {
      case 'fields': {
        const array =
          expression === undefined ? undefined : ArrayLiteralAst.cast(expression.syntax);
        if (array === undefined) return unsupported('expects a list of field names.', arg.span);
        const names: string[] = [];
        const written: (IndexDirection | undefined)[] = [];
        for (const element of array.elements()) {
          const path =
            PathExprAst.cast(element.syntax) ?? FunctionCallAst.cast(element.syntax)?.memberPath();
          if (path !== undefined) {
            return unsupported(
              `lists the dotted path "${path.path().join('.')}"; an index lists fields of its model by name, and Prisma 7 refuses the path as an unknown field.`,
              arg.span,
            );
          }
          const name = IdentifierAst.cast(element.syntax)?.name();
          if (name !== undefined) {
            names.push(name);
            written.push(undefined);
            continue;
          }
          const call = FunctionCallAst.cast(element.syntax);
          const callee = call?.path()[0];
          if (call === undefined || callee === undefined) {
            return unsupported('expects a list of field names.', arg.span);
          }
          let direction: IndexDirection | undefined;
          for (const fieldArg of call.args()) {
            const fieldKey = fieldArg.name()?.name();
            if (fieldKey === 'sort') {
              if (primaryKey) return unsupported(primaryKeySortMessage(callee), arg.span);
              direction = directionOf(fieldArg.value());
              if (direction === undefined) {
                return unsupported(invalidSortMessage(callee), arg.span);
              }
            } else {
              return unsupported(unsupportedFieldArgumentMessage(callee, fieldKey), arg.span);
            }
          }
          names.push(callee);
          written.push(direction);
        }
        directions = written;
        fields = names;
        break;
      }
      case 'map':
        map =
          expression === undefined
            ? undefined
            : StringLiteralExprAst.cast(expression.syntax)?.value();
        if (map === undefined) return unsupported('map must be a string.', arg.span);
        break;
      case 'name':
        break;
      case 'sort': {
        if (primaryKey) return unsupported(primaryKeySortMessage(undefined), arg.span);
        if (!fieldLevel) {
          return unsupported(
            'argument "sort" is not supported on the attribute; write it on a field of the list, as in title(sort: Desc).',
            arg.span,
          );
        }
        const direction = directionOf(expression);
        if (direction === undefined) return unsupported(invalidSortMessage(undefined), arg.span);
        directions = [direction];
        break;
      }
      case 'length':
      case 'ops':
        return unsupported(unsupportedFieldArgumentMessage(undefined, key), arg.span);
      case 'type': {
        const token =
          expression === undefined ? undefined : IdentifierAst.cast(expression.syntax)?.name();
        typeToken = token;
        type =
          token !== undefined && Object.hasOwn(indexTypes, token) ? indexTypes[token] : undefined;
        if (type === undefined) {
          return unsupported(
            `type "${token ?? ''}" is not an index type Prisma 8 supports.`,
            arg.span,
          );
        }
        break;
      }
      case 'where': {
        if (primaryKey) {
          return unsupported('argument "where" is not supported on a primary key.', arg.span);
        }
        const parsedWhere = parseWhereClause(expression);
        if (parsedWhere === undefined) {
          return unsupported(
            'argument "where" must be raw("...") or a non-empty object that gives each field true, false, null, a number, a string (for an enum, the value as the database has it), or { not: ... } with one of these.',
            arg.span,
          );
        }
        where = parsedWhere;
        break;
      }
      default:
        return unsupported(`argument "${key ?? ''}" is not supported.`, arg.span);
    }
  }
  if (type !== undefined && !orderedIndexTypes.includes(type)) {
    const sorted = (fields ?? []).filter((_, position) => directions[position] !== undefined);
    if (sorted.length > 0 || (fieldLevel && directions.length > 0)) {
      return unsupported(
        `sorts ${sorted.length > 0 ? sorted.map((name) => `"${name}"`).join(', ') : 'its field'} with "sort", but type "${typeToken ?? ''}" is an index type whose columns have no order, so no database Prisma 7 migrated holds this index. Remove "sort", or drop type "${typeToken ?? ''}" to get a B-tree index.`,
        attribute.span,
      );
    }
  }
  return {
    fields,
    directions,
    map,
    type,
    ...(where !== undefined ? { where } : {}),
    span: attribute.span,
  };
}

function parseWhereClause(expression: ExpressionAst | undefined): IndexWhereClause | undefined {
  if (expression === undefined) return undefined;
  const call = FunctionCallAst.cast(expression.syntax);
  if (call !== undefined) {
    const path = call.path();
    const args = [...call.args()];
    if (path.length !== 1 || path[0] !== 'raw' || args.length !== 1) return undefined;
    const [rawArg] = args;
    if (rawArg === undefined || rawArg.name() !== undefined) return undefined;
    const rawValue = rawArg.value();
    const sql =
      rawValue === undefined ? undefined : StringLiteralExprAst.cast(rawValue.syntax)?.value();
    if (sql === undefined || sql.trim().length === 0) return undefined;
    return { kind: 'raw', sql };
  }
  const object = ObjectLiteralExprAst.cast(expression.syntax);
  if (object === undefined) return undefined;
  const entries: IndexWhereEntry[] = [];
  for (const entry of object.fields()) {
    const field = entry.keyName();
    const negated = negatedValue(entry.value());
    const value = parseWhereValue(negated ?? entry.value());
    if (field === undefined || value === undefined) return undefined;
    entries.push({ field, not: negated !== undefined, value });
  }
  return entries.length === 0 ? undefined : { kind: 'fields', entries };
}

function negatedValue(expression: ExpressionAst | undefined): ExpressionAst | undefined {
  if (expression === undefined) return undefined;
  const fields = [...(ObjectLiteralExprAst.cast(expression.syntax)?.fields() ?? [])];
  return fields.length === 1 && fields[0]?.keyName() === 'not' ? fields[0].value() : undefined;
}

function parseWhereValue(expression: ExpressionAst | undefined): IndexWhereValue | undefined {
  if (expression === undefined) return undefined;
  const boolValue = BooleanLiteralExprAst.cast(expression.syntax)?.value();
  if (boolValue !== undefined) return { kind: 'boolean', value: boolValue };
  const numText = NumberLiteralExprAst.cast(expression.syntax)?.token()?.text;
  if (numText !== undefined) return { kind: 'number', value: numText };
  const strValue = StringLiteralExprAst.cast(expression.syntax)?.value();
  if (strValue !== undefined) return { kind: 'string', value: strValue };
  const ident = IdentifierAst.cast(expression.syntax)?.name();
  if (ident === 'null') return { kind: 'null' };
  return undefined;
}

function directionOf(expression: ExpressionAst | undefined): IndexDirection | undefined {
  const token =
    expression === undefined ? undefined : IdentifierAst.cast(expression.syntax)?.name();
  return token === 'Asc' ? 'asc' : token === 'Desc' ? 'desc' : undefined;
}

function onField(field: string | undefined): string {
  return field === undefined ? '' : ` on field "${field}"`;
}

function primaryKeySortMessage(field: string | undefined): string {
  return `argument "sort"${onField(field)} is not supported: a primary key takes column names only. Remove "sort" from the primary key; to sort the same columns, add an @@index with sort.`;
}

function invalidSortMessage(field: string | undefined): string {
  return `argument "sort"${onField(field)} must be Asc or Desc. Write sort: Asc or sort: Desc.`;
}

function unsupportedFieldArgumentMessage(
  field: string | undefined,
  key: string | undefined,
): string {
  switch (key) {
    case 'length':
      return `argument "length"${onField(field)} is not supported: a Prisma 8 index column has no prefix length. Remove "length".`;
    case 'ops':
      return `argument "ops"${onField(field)} is not supported: a Prisma 8 index column carries no operator class. Remove "ops"; the index then uses the column type's default operator class.`;
    default:
      return `argument "${key ?? ''}"${onField(field)} is not supported: the only argument an index field takes is "sort". Remove it.`;
  }
}

/**
 * A generated constraint name as Prisma 7 spells it: `base` cut so that
 * `base + suffix` is at most `maxBytes` bytes, cut on a character boundary,
 * with the suffix kept whole. Prisma 7.10.0 emits `..._aVeryLongCo_idx` for a
 * long `@@index`, `..._AB_pkey` and `..._B_index` for a long implicit junction,
 * and cuts a multi-byte name before the character that would cross the budget.
 */
export function prisma7ConstraintName(base: string, suffix: string, maxBytes: number): string {
  return `${clipToUtf8Bytes(base, maxBytes - utf8ByteLength(suffix))}${suffix}`;
}

/** Prisma 7's default index name: `{table}_{columns}_idx`, or `_key` for a unique index, cut to `maxBytes`. */
export function defaultIndexName(
  tableName: string,
  columns: readonly string[],
  unique: boolean,
  maxBytes: number,
): string {
  return prisma7ConstraintName(
    `${tableName}_${columns.join('_')}`,
    unique ? '_key' : '_idx',
    maxBytes,
  );
}

export function indexNode(
  tableName: string,
  columns: readonly string[],
  attribute: IndexAttribute,
  unique: boolean,
  maxBytes: number,
  where?: string,
): IndexNode {
  const indexColumns: readonly IndexColumn[] = columns.map((name, position) => {
    const direction = attribute.directions[position];
    return direction === undefined ? name : { name, direction };
  });
  return {
    columns: indexColumns,
    ...(attribute.type === undefined
      ? { type: undefined, options: undefined }
      : { type: attribute.type, options: {} }),
    where,
    unique: unique ? true : undefined,
    map: attribute.map ?? defaultIndexName(tableName, columns, unique, maxBytes),
    name: undefined,
  };
}
