import {
  buildOperation,
  type CodecTypesBase,
  returnsNullOnNullInput,
  toExpr,
} from '@internal/sql-relational-core/expression';
import { PG_BOOL_CODEC_ID, PG_INT4_CODEC_ID } from '@internal/target-postgres/codec-ids';
import { structuredError } from '@internal/utils/structured-error';
import type { QueryOperationTypes } from '../types/operation-types';
import { LQUERY_CODEC_ID, LTREE_CODEC_ID, LTXTQUERY_CODEC_ID } from './constants';

const LTREE_REF = { codecId: LTREE_CODEC_ID } as const;
const LQUERY_REF = { codecId: LQUERY_CODEC_ID } as const;
const LTXTQUERY_REF = { codecId: LTXTQUERY_CODEC_ID } as const;
const INT4_REF = { codecId: PG_INT4_CODEC_ID } as const;

const SELF = { codecId: LTREE_CODEC_ID } as const;

function operation<Result extends string>(
  method: string,
  template: string,
  result: Result,
  args: readonly { readonly ref: { readonly codecId: string }; readonly value: unknown }[],
  self: unknown,
) {
  return buildOperation({
    method,
    args: [toExpr(self, LTREE_REF), ...args.map(({ ref, value }) => toExpr(value, ref))],
    returns: returnsNullOnNullInput(result, [self, ...args.map(({ value }) => value)]),
    lowering: { targetFamily: 'sql', template },
  });
}

function predicate(method: string, operator: string, ref: { readonly codecId: string }) {
  return {
    self: SELF,
    impl: (self: unknown, other: unknown) =>
      operation(
        method,
        `(({{self}}) ${operator} ({{arg0}}))`,
        PG_BOOL_CODEC_ID,
        [{ ref, value: other }],
        self,
      ),
  } as const;
}

const placeholders = (count: number) =>
  Array.from({ length: count }, (_, index) => `{{arg${index}}}`);

export function ltreeQueryOperations<CT extends CodecTypesBase>(): QueryOperationTypes<CT> {
  return {
    isAncestorOf: predicate('isAncestorOf', '@>', LTREE_REF),
    isDescendantOf: predicate('isDescendantOf', '<@', LTREE_REF),
    matchesLquery: predicate('matchesLquery', '~', LQUERY_REF),
    matchesLtxtquery: predicate('matchesLtxtquery', '@', LTXTQUERY_REF),
    nlevel: {
      self: SELF,
      impl: (self: unknown) => operation('nlevel', 'nlevel({{self}})', PG_INT4_CODEC_ID, [], self),
    },
    subpath: {
      self: SELF,
      impl: (self: unknown, offset: unknown, length?: unknown) => {
        const args = [offset, ...(length === undefined ? [] : [length])];
        return operation(
          'subpath',
          `subpath(${['{{self}}', ...placeholders(args.length)].join(', ')})`,
          LTREE_CODEC_ID,
          args.map((value) => ({ ref: INT4_REF, value })),
          self,
        );
      },
    },
    subltree: {
      self: SELF,
      impl: (self: unknown, start: unknown, end: unknown) =>
        operation(
          'subltree',
          'subltree({{self}}, {{arg0}}, {{arg1}})',
          LTREE_CODEC_ID,
          [
            { ref: INT4_REF, value: start },
            { ref: INT4_REF, value: end },
          ],
          self,
        ),
    },
    lca: {
      self: SELF,
      impl: (self, other, ...more) => {
        const others: readonly unknown[] = [other, ...more];
        const missing = others.indexOf(undefined);
        if (missing !== -1) {
          throw structuredError(
            'RUNTIME.ARGUMENT_INVALID',
            `lca: path ${missing + 1} is undefined. Pass a path, or leave the argument out.`,
            { meta: { helper: 'lca', argument: `path${missing + 1}`, received: undefined } },
          );
        }
        return buildOperation({
          method: 'lca',
          args: [toExpr(self, LTREE_REF), ...others.map((path) => toExpr(path, LTREE_REF))],
          returns: { codecId: LTREE_CODEC_ID, nullable: true },
          lowering: {
            targetFamily: 'sql',
            template: `lca(${['{{self}}', ...placeholders(others.length)].join(', ')})`,
          },
        });
      },
    },
  };
}
