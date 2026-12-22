import type {
  QueryOperationTypesFunction,
  SqlQueryOperationTypes,
} from '@internal/sql-contract/types';
import type {
  CodecTypesBase,
  Expression,
  TraitExpression,
} from '@internal/sql-relational-core/expression';

/** A text expression of any nullability, such as a column, or a text value that is not `null`. */
type TextualOperand<CT extends CodecTypesBase> =
  | Extract<TraitExpression<readonly ['textual'], boolean, CT>, { buildAst(): unknown }>
  | TraitExpression<readonly ['textual'], false, CT>;

export type QueryOperationTypes<CT extends CodecTypesBase> = SqlQueryOperationTypes<
  CT,
  {
    readonly unaccent: {
      readonly self: { readonly traits: readonly ['textual'] };
      readonly impl: (
        self: TextualOperand<CT>,
      ) => Expression<{ codecId: 'pg/text@1'; nullable: false }>;
    };
  }
>;

/** {@link QueryOperationTypes} as a function of the contract's codec types, for a contract written in TypeScript. */
export interface QueryOperationTypesForCodecs extends QueryOperationTypesFunction {
  readonly queryOperationTypes: QueryOperationTypes<this['codecTypes']>;
}
