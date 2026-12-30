import type { QueryOperationTypesFunction } from '@internal/sql-contract/types';
import type {
  CodecExpression,
  CodecIdsWithTrait,
  CodecTypesBase,
  Expression,
} from '@internal/sql-relational-core/expression';

/** The operands are a text expression of any nullability, such as a column, or a text value that is not `null`. */
type TextualOperation<CT extends CodecTypesBase, Result extends string> = {
  readonly self: { readonly traits: readonly ['textual'] };
  readonly impl: {
    (
      self: CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
      other: CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
    ): Expression<{ codecId: Result; nullable: false }>;
    (
      self:
        | Expression<{
            codecId: CodecIdsWithTrait<CT, readonly ['textual']>;
            nullable: boolean;
            many?: never;
          }>
        | CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
      other:
        | Expression<{
            codecId: CodecIdsWithTrait<CT, readonly ['textual']>;
            nullable: boolean;
            many?: never;
          }>
        | CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
    ): Expression<{ codecId: Result; nullable: true }>;
  };
};

type Measure<CT extends CodecTypesBase> = TextualOperation<CT, 'pg/float4@1'>;
type Predicate<CT extends CodecTypesBase> = TextualOperation<CT, 'pg/bool@1'>;

/**
 * The operations, as an object type of its own: a contract that an application exports then names this type once in its emitted declarations, where a type that resolves to another one is written out in full, past the length TypeScript emits.
 *
 * It must stay a type alias. An interface is not assignable to `Record<string, unknown>`, so the contract would silently have none of these operations.
 */
export type QueryOperationTypes<CT extends CodecTypesBase> = {
  readonly trgmSimilarity: Measure<CT>;
  readonly trgmWordSimilarity: Measure<CT>;
  readonly trgmStrictWordSimilarity: Measure<CT>;
  readonly trgmSimilar: Predicate<CT>;
  readonly trgmWordSimilar: Predicate<CT>;
  readonly trgmStrictWordSimilar: Predicate<CT>;
  readonly trgmDistance: Measure<CT>;
  readonly trgmWordDistance: Measure<CT>;
  readonly trgmStrictWordDistance: Measure<CT>;
};

/** {@link QueryOperationTypes} as a function of the contract's codec types, for a contract written in TypeScript. */
export interface QueryOperationTypesForCodecs extends QueryOperationTypesFunction {
  readonly queryOperationTypes: QueryOperationTypes<this['codecTypes']>;
}
