import type {
  QueryOperationTypesFunction,
  SqlQueryOperationTypes,
} from '@internal/sql-contract/types';
import type { Expression, TraitExpression } from '@internal/sql-relational-core/expression';

type CodecTypesBase = Record<string, { readonly input: unknown; readonly output: unknown }>;

type TextualSelfSpec = { readonly traits: readonly ['textual'] };

/** A text expression of any nullability, such as a column, or a text value that is not `null`. */
export type TextualOperand<CT extends CodecTypesBase> =
  | Extract<TraitExpression<readonly ['textual'], boolean, CT>, { buildAst(): unknown }>
  | TraitExpression<readonly ['textual'], false, CT>;

type TextualOperation<CT extends CodecTypesBase, Result extends string> = {
  readonly self: TextualSelfSpec;
  readonly impl: (
    self: TextualOperand<CT>,
    other: TextualOperand<CT>,
  ) => Expression<{ codecId: Result; nullable: false }>;
};

type Measure<CT extends CodecTypesBase> = TextualOperation<CT, 'pg/float4@1'>;
type Predicate<CT extends CodecTypesBase> = TextualOperation<CT, 'pg/bool@1'>;

export type QueryOperationTypes<CT extends CodecTypesBase> = SqlQueryOperationTypes<
  CT,
  {
    readonly trgmSimilarity: Measure<CT>;
    readonly trgmWordSimilarity: Measure<CT>;
    readonly trgmStrictWordSimilarity: Measure<CT>;
    readonly trgmSimilar: Predicate<CT>;
    readonly trgmWordSimilar: Predicate<CT>;
    readonly trgmStrictWordSimilar: Predicate<CT>;
    readonly trgmDistance: Measure<CT>;
    readonly trgmWordDistance: Measure<CT>;
    readonly trgmStrictWordDistance: Measure<CT>;
  }
>;

/** {@link QueryOperationTypes} as a function of the contract's codec types, for a contract written in TypeScript. */
export interface QueryOperationTypesForCodecs extends QueryOperationTypesFunction {
  readonly queryOperationTypes: QueryOperationTypes<this['codecTypes']>;
}
