import type { QueryOperationTypesFunction } from '@internal/sql-contract/types';
import type {
  CodecExpression,
  CodecIdsWithTrait,
  CodecTypesBase,
  Expression,
} from '@internal/sql-relational-core/expression';

/** The field compared with another text. */
type Comparison<CT extends CodecTypesBase> = {
  readonly self: { readonly traits: readonly ['textual'] };
  readonly impl: {
    (
      self: CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
      other: CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
    ): Expression<{ codecId: 'pg/int4@1'; nullable: false }>;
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
    ): Expression<{ codecId: 'pg/int4@1'; nullable: true }>;
  };
};

/** A phonetic code of the field. */
type Code<CT extends CodecTypesBase> = {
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

/**
 * The operations, as an object type of its own: a contract that an application exports then names this type once in its emitted declarations, where a type that resolves to another one is written out in full, past the length TypeScript emits.
 *
 * It must stay a type alias. An interface is not assignable to `Record<string, unknown>`, so the contract would silently have none of these operations.
 */
export type QueryOperationTypes<CT extends CodecTypesBase> = {
  readonly fuzzyLevenshtein: Comparison<CT>;
  readonly fuzzyLevenshteinLessEqual: {
    readonly self: { readonly traits: readonly ['textual'] };
    readonly impl: {
      (
        self: CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
        other: CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
        maxDistance: CodecExpression<'pg/int4@1', false, CT>,
      ): Expression<{ codecId: 'pg/int4@1'; nullable: false }>;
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
        maxDistance: CodecExpression<'pg/int4@1', false, CT>,
      ): Expression<{ codecId: 'pg/int4@1'; nullable: true }>;
    };
  };
  readonly fuzzySoundex: Code<CT>;
  readonly fuzzyDifference: Comparison<CT>;
  readonly fuzzyMetaphone: {
    readonly self: { readonly traits: readonly ['textual'] };
    readonly impl: {
      (
        self: CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
        maxOutputLength: CodecExpression<'pg/int4@1', false, CT>,
      ): Expression<{ codecId: 'pg/text@1'; nullable: false }>;
      (
        self:
          | Expression<{
              codecId: CodecIdsWithTrait<CT, readonly ['textual']>;
              nullable: boolean;
              many?: never;
            }>
          | CodecExpression<CodecIdsWithTrait<CT, readonly ['textual']>, false, CT>,
        maxOutputLength: CodecExpression<'pg/int4@1', false, CT>,
      ): Expression<{ codecId: 'pg/text@1'; nullable: true }>;
    };
  };
  readonly fuzzyDmetaphone: Code<CT>;
  readonly fuzzyDmetaphoneAlt: Code<CT>;
};

/** {@link QueryOperationTypes} as a function of the contract's codec types, for a contract written in TypeScript. */
export interface QueryOperationTypesForCodecs extends QueryOperationTypesFunction {
  readonly queryOperationTypes: QueryOperationTypes<this['codecTypes']>;
}
