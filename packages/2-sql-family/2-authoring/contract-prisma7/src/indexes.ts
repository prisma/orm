import type { ContractSourceDiagnostic } from '@internal/config/config-types';
import type { PslSpan, ResolvedAttribute } from '@internal/psl-parser';
import {
  ArrayLiteralAst,
  FunctionCallAst,
  IdentifierAst,
  PathExprAst,
  StringLiteralExprAst,
} from '@internal/psl-parser/syntax';
import type { IndexNode } from '@internal/sql-contract-ts/contract-builder';
import { clipToUtf8Bytes, utf8ByteLength } from '@internal/utils/text';
import { prisma7Diagnostic } from './diagnostics';

export type Prisma7IndexSort = 'Asc' | 'Desc';

/** `@@index([...])`, `@@unique([...])`, `@unique`, `@@id([...])`, `@id` as Prisma 7 spells them. */
export interface IndexAttribute {
  readonly fields: readonly string[] | undefined;
  readonly map: string | undefined;
  readonly type: string | undefined;
  readonly where: string | undefined;
  readonly sorts: readonly (Prisma7IndexSort | undefined)[];
  readonly span: PslSpan;
}

export function parseIndexAttribute(
  attribute: ResolvedAttribute,
  owner: string,
  sourceId: string,
  indexTypes: Readonly<Record<string, string>>,
  diagnostics: ContractSourceDiagnostic[],
): IndexAttribute | undefined {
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
  let map: string | undefined;
  let type: string | undefined;
  let where: string | undefined;
  let sorts: (Prisma7IndexSort | undefined)[] = [];
  for (const arg of attribute.args) {
    const key = arg.kind === 'positional' ? 'fields' : arg.name;
    const expression = arg.expression;
    switch (key) {
      case 'fields': {
        const array =
          expression === undefined ? undefined : ArrayLiteralAst.cast(expression.syntax);
        if (array === undefined) return unsupported('expects a list of field names.', arg.span);
        const names: string[] = [];
        for (const element of array.elements()) {
          const call = FunctionCallAst.cast(element.syntax);
          const path = PathExprAst.cast(element.syntax) ?? call?.memberPath();
          if (path !== undefined) {
            return unsupported(
              `lists the dotted path "${path.path().join('.')}"; an index lists fields of its model by name, and Prisma 7 refuses the path as an unknown field.`,
              arg.span,
            );
          }
          const name = IdentifierAst.cast(element.syntax)?.name() ?? call?.path()[0];
          if (name === undefined) {
            return unsupported(
              'expects a field name, optionally with sort: Asc or sort: Desc.',
              arg.span,
            );
          }
          let sort: Prisma7IndexSort | undefined;
          if (call !== undefined) {
            const args = [...call.args()];
            const value = args[0]?.value();
            const token =
              value === undefined ? undefined : IdentifierAst.cast(value.syntax)?.name();
            if (
              attribute.name === 'id' ||
              args.length !== 1 ||
              args[0]?.name()?.name() !== 'sort' ||
              (token !== 'Asc' && token !== 'Desc')
            ) {
              return unsupported(
                'an index field accepts only sort: Asc or sort: Desc; primary-key field arguments are not supported.',
                arg.span,
              );
            }
            sort = token;
          }
          names.push(name);
          sorts.push(sort);
        }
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
        const token =
          expression === undefined ? undefined : IdentifierAst.cast(expression.syntax)?.name();
        if (attribute.name !== 'unique' || (token !== 'Asc' && token !== 'Desc')) {
          return unsupported('sort must be Asc or Desc on a unique field.', arg.span);
        }
        sorts = [token];
        break;
      }
      case 'where': {
        const call = expression === undefined ? undefined : FunctionCallAst.cast(expression.syntax);
        const args = call === undefined ? [] : [...call.args()];
        const value = args[0]?.value();
        where = value === undefined ? undefined : StringLiteralExprAst.cast(value.syntax)?.value();
        if (
          attribute.name === 'id' ||
          call?.path().join('.') !== 'raw' ||
          args.length !== 1 ||
          args[0]?.name() !== undefined ||
          where === undefined ||
          where.trim().length === 0
        ) {
          return unsupported('where must be raw("SQL predicate") on a secondary index.', arg.span);
        }
        break;
      }
      case 'type': {
        const token =
          expression === undefined ? undefined : IdentifierAst.cast(expression.syntax)?.name();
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
      default:
        return unsupported(`argument "${key ?? ''}" is not supported.`, arg.span);
    }
  }
  return { fields, map, type, where, sorts, span: attribute.span };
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
  renderElement: (column: string, sort: Prisma7IndexSort | undefined) => string,
): IndexNode {
  return {
    ...(attribute.sorts.some((sort) => sort === 'Desc')
      ? {
          expression: columns
            .map((column, index) => renderElement(column, attribute.sorts[index]))
            .join(', '),
        }
      : { columns }),
    ...(attribute.type === undefined
      ? { type: undefined, options: undefined }
      : { type: attribute.type, options: {} }),
    where: attribute.where,
    unique: unique ? true : undefined,
    map: attribute.map ?? defaultIndexName(tableName, columns, unique, maxBytes),
    name: undefined,
  };
}
