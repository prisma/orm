import type { QueryOperationTypesFunction } from '@internal/sql-contract/types';
import type {
  CodecExpression,
  CodecIdsWithTrait,
  CodecTypesBase,
  Expression,
} from '@internal/sql-relational-core/expression';

/**
 * The operations, as an object type of its own: a contract that an application exports then names this type once in its emitted declarations, where a type that resolves to another one is written out in full, past the length TypeScript emits.
 *
 * It must stay a type alias. An interface is not assignable to `Record<string, unknown>`, so the contract would silently have none of these operations.
 */
export type QueryOperationTypes<CT extends CodecTypesBase> = {
  readonly unaccent: {
    readonly self: { readonly traits: readonly ['textual'] };
    readonly impl: {
      (
        self: CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
      ): Expression<{ codecId: 'pg/text@1'; nullable: false }>;
      (
        self:
          | Expression<{
              codecId: CodecIdsWithTrait<CT, readonly ['textual']>;
              nullable: boolean;
              many?: never;
            }>
          | CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
      ): Expression<{ codecId: 'pg/text@1'; nullable: true }>;
    };
  };
};

/** {@link QueryOperationTypes} as a function of the contract's codec types, for a contract written in TypeScript. */
export interface QueryOperationTypesForCodecs extends QueryOperationTypesFunction {
  readonly queryOperationTypes: QueryOperationTypes<this['codecTypes']>;
}
