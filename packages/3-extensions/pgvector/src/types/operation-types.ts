import type { QueryOperationTypesFunction } from '@internal/sql-contract/types';
import type { CodecExpression, Expression } from '@internal/sql-relational-core/expression';

type CodecTypesBase = Record<string, { readonly input: unknown; readonly output: unknown }>;

/** Options of a distance operation. `precision: 'half'` casts both vectors to `halfvec(n)`, with `n` the column's dimension, so a query uses an index declared on `("column"::halfvec(n))`. */
export interface VectorDistanceOptions {
  readonly precision?: 'half';
}

/** A distance between two vectors, as a query operation. */
export type VectorDistance<CT extends CodecTypesBase> = {
  readonly self: { readonly codecId: 'pg/vector@1' };
  readonly impl: {
    (
      self: CodecExpression<'pg/vector@1', false, CT>,
      other: CodecExpression<'pg/vector@1', false, CT>,
      options?: VectorDistanceOptions,
    ): Expression<{ codecId: 'pg/float8@1'; nullable: false }>;
    (
      self: CodecExpression<'pg/vector@1', boolean, CT>,
      other: CodecExpression<'pg/vector@1', boolean, CT>,
      options?: VectorDistanceOptions,
    ): Expression<{ codecId: 'pg/float8@1'; nullable: true }>;
  };
};

/** A function of one vector, as a query operation. */
export type VectorFunction<CT extends CodecTypesBase, Result extends string> = {
  readonly self: { readonly codecId: 'pg/vector@1' };
  readonly impl: {
    (
      self: CodecExpression<'pg/vector@1', false, CT>,
    ): Expression<{ codecId: Result; nullable: false }>;
    (
      self: CodecExpression<'pg/vector@1', boolean, CT>,
    ): Expression<{ codecId: Result; nullable: true }>;
  };
};

/** Flat operation signatures for the query builder. An object type alias of its own, so that the declarations of an application's exported contract name it instead of writing every signature out. An interface would not do: it is not assignable to `Record<string, unknown>`, and the contract would lose the operations. */
export type QueryOperationTypes<CT extends CodecTypesBase> = {
  readonly cosineDistance: VectorDistance<CT>;
  readonly cosineSimilarity: VectorDistance<CT>;
  readonly l2Distance: VectorDistance<CT>;
  readonly negativeInnerProduct: VectorDistance<CT>;
  readonly innerProduct: VectorDistance<CT>;
  readonly l1Distance: VectorDistance<CT>;
  readonly vectorDims: VectorFunction<CT, 'pg/int4@1'>;
  readonly vectorNorm: VectorFunction<CT, 'pg/float8@1'>;
  readonly l2Normalize: VectorFunction<CT, 'pg/vector@1'>;
  readonly subvector: {
    readonly self: { readonly codecId: 'pg/vector@1' };
    readonly impl: {
      (
        self: CodecExpression<'pg/vector@1', false, CT>,
        start: CodecExpression<'pg/int4@1', false, CT>,
        count: CodecExpression<'pg/int4@1', false, CT>,
      ): Expression<{ codecId: 'pg/vector@1'; nullable: false }>;
      (
        self: CodecExpression<'pg/vector@1', boolean, CT>,
        start: CodecExpression<'pg/int4@1', boolean, CT>,
        count: CodecExpression<'pg/int4@1', boolean, CT>,
      ): Expression<{ codecId: 'pg/vector@1'; nullable: true }>;
    };
  };
  readonly binaryQuantize: VectorFunction<CT, 'pg/bit@1'>;
};

/** {@link QueryOperationTypes} as a function of the contract's codec types, for a contract written in TypeScript. */
export interface QueryOperationTypesForCodecs extends QueryOperationTypesFunction {
  readonly queryOperationTypes: QueryOperationTypes<this['codecTypes']>;
}
