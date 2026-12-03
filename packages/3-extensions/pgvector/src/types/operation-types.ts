import type {
  QueryOperationTypesFunction,
  SqlQueryOperationTypes,
} from '@internal/sql-contract/types';
import type {
  CodecExpression,
  Expression,
  OperandNullable,
} from '@internal/sql-relational-core/expression';

type CodecTypesBase = Record<string, { readonly input: unknown; readonly output: unknown }>;

/**
 * Operation type definitions for pgvector extension.
 *
 * This file exports type-only definitions for operation method signatures.
 * These types are imported by contract.d.ts files for compile-time type inference.
 */

/** Flat operation signatures for the query builder. */
export type QueryOperationTypes<CT extends CodecTypesBase> = SqlQueryOperationTypes<
  CT,
  {
    readonly cosineDistance: {
      readonly self: { readonly codecId: 'pg/vector@1' };
      readonly impl: <
        Self extends CodecExpression<'pg/vector@1', boolean, CT>,
        Other extends CodecExpression<'pg/vector@1', boolean, CT>,
      >(
        self: Self,
        other: Other,
      ) => Expression<{ codecId: 'pg/float8@1'; nullable: OperandNullable<Self | Other> }>;
    };
    readonly cosineSimilarity: {
      readonly self: { readonly codecId: 'pg/vector@1' };
      readonly impl: <
        Self extends CodecExpression<'pg/vector@1', boolean, CT>,
        Other extends CodecExpression<'pg/vector@1', boolean, CT>,
      >(
        self: Self,
        other: Other,
      ) => Expression<{ codecId: 'pg/float8@1'; nullable: OperandNullable<Self | Other> }>;
    };
  }
>;

/** {@link QueryOperationTypes} as a function of the contract's codec types, for a contract written in TypeScript. */
export interface QueryOperationTypesForCodecs extends QueryOperationTypesFunction {
  readonly queryOperationTypes: QueryOperationTypes<this['codecTypes']>;
}
