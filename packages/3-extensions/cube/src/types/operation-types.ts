import type { QueryOperationTypesFunction } from '@internal/sql-contract/types';
import type {
  CodecExpression,
  CodecTypesBase,
  Expression,
} from '@internal/sql-relational-core/expression';

/**
 * The cube operations. An operand is a column or other cube expression, or a value: a point as its coordinates, or a box as two corners.
 */
export type QueryOperationTypes<CT extends CodecTypesBase> = {
  readonly distance: {
    readonly self: { readonly codecId: 'pg/cube@1' };
    readonly impl: (
      self: CodecExpression<'pg/cube@1', boolean, CT>,
      other: CodecExpression<'pg/cube@1', boolean, CT>,
    ) => Expression<{ codecId: 'pg/float8@1'; nullable: false }>;
  };
  readonly contains: {
    readonly self: { readonly codecId: 'pg/cube@1' };
    readonly impl: (
      self: CodecExpression<'pg/cube@1', boolean, CT>,
      other: CodecExpression<'pg/cube@1', boolean, CT>,
    ) => Expression<{ codecId: 'pg/bool@1'; nullable: false }>;
  };
  readonly containedIn: {
    readonly self: { readonly codecId: 'pg/cube@1' };
    readonly impl: (
      self: CodecExpression<'pg/cube@1', boolean, CT>,
      other: CodecExpression<'pg/cube@1', boolean, CT>,
    ) => Expression<{ codecId: 'pg/bool@1'; nullable: false }>;
  };
  readonly overlaps: {
    readonly self: { readonly codecId: 'pg/cube@1' };
    readonly impl: (
      self: CodecExpression<'pg/cube@1', boolean, CT>,
      other: CodecExpression<'pg/cube@1', boolean, CT>,
    ) => Expression<{ codecId: 'pg/bool@1'; nullable: false }>;
  };
  readonly cubeDim: {
    readonly self: { readonly codecId: 'pg/cube@1' };
    readonly impl: (
      self: CodecExpression<'pg/cube@1', boolean, CT>,
    ) => Expression<{ codecId: 'pg/int4@1'; nullable: false }>;
  };
  readonly cubeLl: {
    readonly self: { readonly codecId: 'pg/cube@1' };
    readonly impl: (
      self: CodecExpression<'pg/cube@1', boolean, CT>,
      coordinate: CodecExpression<'pg/int4@1', false, CT>,
    ) => Expression<{ codecId: 'pg/float8@1'; nullable: false }>;
  };
  readonly cubeUr: {
    readonly self: { readonly codecId: 'pg/cube@1' };
    readonly impl: (
      self: CodecExpression<'pg/cube@1', boolean, CT>,
      coordinate: CodecExpression<'pg/int4@1', false, CT>,
    ) => Expression<{ codecId: 'pg/float8@1'; nullable: false }>;
  };
};

/** {@link QueryOperationTypes} as a function of the contract's codec types, for a contract written in TypeScript. */
export interface QueryOperationTypesForCodecs extends QueryOperationTypesFunction {
  readonly queryOperationTypes: QueryOperationTypes<this['codecTypes']>;
}
