import type {
  QueryOperationTypesFunction,
  SqlQueryOperationTypes,
} from '@internal/sql-contract/types';
import type {
  CodecExpression,
  CodecTypesBase,
  Expression,
  TraitExpression,
} from '@internal/sql-relational-core/expression';

type TextualSelfSpec = { readonly traits: readonly ['textual'] };

/** A text expression of any nullability, such as a column, or a text value that is not `null`. */
type TextualOperand<CT extends CodecTypesBase> =
  | Extract<TraitExpression<readonly ['textual'], boolean, CT>, { buildAst(): unknown }>
  | TraitExpression<readonly ['textual'], false, CT>;

/** An `integer` argument: a number, or an `int4` expression that is not `null`. */
type IntegerOperand<CT extends CodecTypesBase> = CodecExpression<'pg/int4@1', false, CT>;

type Result<Codec extends string> = Expression<{ codecId: Codec; nullable: false }>;

/** `field` compared with another text. */
type Comparison<CT extends CodecTypesBase> = {
  readonly self: TextualSelfSpec;
  readonly impl: (self: TextualOperand<CT>, other: TextualOperand<CT>) => Result<'pg/int4@1'>;
};

/** A phonetic code of `field`. */
type Code<CT extends CodecTypesBase> = {
  readonly self: TextualSelfSpec;
  readonly impl: (self: TextualOperand<CT>) => Result<'pg/text@1'>;
};

export type QueryOperationTypes<CT extends CodecTypesBase> = SqlQueryOperationTypes<
  CT,
  {
    readonly fuzzyLevenshtein: Comparison<CT>;
    readonly fuzzyLevenshteinLessEqual: {
      readonly self: TextualSelfSpec;
      readonly impl: (
        self: TextualOperand<CT>,
        other: TextualOperand<CT>,
        maxDistance: IntegerOperand<CT>,
      ) => Result<'pg/int4@1'>;
    };
    readonly fuzzySoundex: Code<CT>;
    readonly fuzzyDifference: Comparison<CT>;
    readonly fuzzyMetaphone: {
      readonly self: TextualSelfSpec;
      readonly impl: (
        self: TextualOperand<CT>,
        maxOutputLength: IntegerOperand<CT>,
      ) => Result<'pg/text@1'>;
    };
    readonly fuzzyDmetaphone: Code<CT>;
    readonly fuzzyDmetaphoneAlt: Code<CT>;
  }
>;

/** {@link QueryOperationTypes} as a function of the contract's codec types, for a contract written in TypeScript. */
export interface QueryOperationTypesForCodecs extends QueryOperationTypesFunction {
  readonly queryOperationTypes: QueryOperationTypes<this['codecTypes']>;
}
