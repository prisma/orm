import type { QueryOperationTypesFunction } from '@internal/sql-contract/types';
import type {
  CodecExpression,
  CodecTypesBase,
  Expression,
} from '@internal/sql-relational-core/expression';

/**
 * The ltree operations. An operand is an expression of any nullability, such as a column, or a value written as a string or a number.
 */
export type QueryOperationTypes<CT extends CodecTypesBase> = {
  readonly isAncestorOf: {
    readonly self: { readonly codecId: 'pg/ltree@1' };
    readonly impl: (
      self: CodecExpression<'pg/ltree@1', boolean, CT>,
      other: CodecExpression<'pg/ltree@1', boolean, CT>,
    ) => Expression<{ codecId: 'pg/bool@1'; nullable: false }>;
  };
  readonly isDescendantOf: {
    readonly self: { readonly codecId: 'pg/ltree@1' };
    readonly impl: (
      self: CodecExpression<'pg/ltree@1', boolean, CT>,
      other: CodecExpression<'pg/ltree@1', boolean, CT>,
    ) => Expression<{ codecId: 'pg/bool@1'; nullable: false }>;
  };
  readonly matchesLquery: {
    readonly self: { readonly codecId: 'pg/ltree@1' };
    readonly impl: (
      self: CodecExpression<'pg/ltree@1', boolean, CT>,
      pattern: CodecExpression<'pg/lquery@1', boolean, CT>,
    ) => Expression<{ codecId: 'pg/bool@1'; nullable: false }>;
  };
  readonly matchesLtxtquery: {
    readonly self: { readonly codecId: 'pg/ltree@1' };
    readonly impl: (
      self: CodecExpression<'pg/ltree@1', boolean, CT>,
      query: CodecExpression<'pg/ltxtquery@1', boolean, CT>,
    ) => Expression<{ codecId: 'pg/bool@1'; nullable: false }>;
  };
  readonly nlevel: {
    readonly self: { readonly codecId: 'pg/ltree@1' };
    readonly impl: (
      self: CodecExpression<'pg/ltree@1', boolean, CT>,
    ) => Expression<{ codecId: 'pg/int4@1'; nullable: false }>;
  };
  readonly subpath: {
    readonly self: { readonly codecId: 'pg/ltree@1' };
    readonly impl: (
      self: CodecExpression<'pg/ltree@1', boolean, CT>,
      offset: CodecExpression<'pg/int4@1', false, CT>,
      length?: CodecExpression<'pg/int4@1', false, CT>,
    ) => Expression<{ codecId: 'pg/ltree@1'; nullable: false }>;
  };
  readonly subltree: {
    readonly self: { readonly codecId: 'pg/ltree@1' };
    readonly impl: (
      self: CodecExpression<'pg/ltree@1', boolean, CT>,
      start: CodecExpression<'pg/int4@1', false, CT>,
      end: CodecExpression<'pg/int4@1', false, CT>,
    ) => Expression<{ codecId: 'pg/ltree@1'; nullable: false }>;
  };
  readonly lca: {
    readonly self: { readonly codecId: 'pg/ltree@1' };
    readonly impl: (
      self: CodecExpression<'pg/ltree@1', boolean, CT>,
      other: CodecExpression<'pg/ltree@1', boolean, CT>,
      ...more: readonly [
        CodecExpression<'pg/ltree@1', boolean, CT>?,
        CodecExpression<'pg/ltree@1', boolean, CT>?,
        CodecExpression<'pg/ltree@1', boolean, CT>?,
        CodecExpression<'pg/ltree@1', boolean, CT>?,
        CodecExpression<'pg/ltree@1', boolean, CT>?,
        CodecExpression<'pg/ltree@1', boolean, CT>?,
      ]
    ) => Expression<{ codecId: 'pg/ltree@1'; nullable: true }>;
  };
};

/** {@link QueryOperationTypes} as a function of the contract's codec types, for a contract written in TypeScript. */
export interface QueryOperationTypesForCodecs extends QueryOperationTypesFunction {
  readonly queryOperationTypes: QueryOperationTypes<this['codecTypes']>;
}
