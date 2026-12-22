import type { QueryOperationTypesFunction } from '@internal/sql-contract/types';
import type {
  CodecExpression,
  CodecTypesBase,
  Expression,
  ListScopeField,
} from '@internal/sql-relational-core/expression';

/**
 * The hstore operations. An operand is an expression of any nullability, such as a column, or a value written in JavaScript.
 */
export type QueryOperationTypes<CT extends CodecTypesBase> = {
  readonly get: {
    readonly self: { readonly codecId: 'pg/hstore@1' };
    readonly impl: (
      self: CodecExpression<'pg/hstore@1', boolean, CT>,
      key: CodecExpression<'pg/text@1', boolean, CT>,
    ) => Expression<{ codecId: 'pg/text@1'; nullable: true }>;
  };
  readonly hasKey: {
    readonly self: { readonly codecId: 'pg/hstore@1' };
    readonly impl: {
      (
        self: CodecExpression<'pg/hstore@1', false, CT>,
        key: CodecExpression<'pg/text@1', false, CT>,
      ): Expression<{ codecId: 'pg/bool@1'; nullable: false }>;
      (
        self: CodecExpression<'pg/hstore@1', boolean, CT>,
        key: CodecExpression<'pg/text@1', boolean, CT>,
      ): Expression<{ codecId: 'pg/bool@1'; nullable: true }>;
    };
  };
  readonly hasAllKeys: {
    readonly self: { readonly codecId: 'pg/hstore@1' };
    readonly impl: {
      (
        self: CodecExpression<'pg/hstore@1', false, CT>,
        keys: readonly string[] | Expression<ListScopeField<'pg/text@1', false, boolean>>,
      ): Expression<{ codecId: 'pg/bool@1'; nullable: false }>;
      (
        self: CodecExpression<'pg/hstore@1', boolean, CT>,
        keys: readonly string[] | Expression<ListScopeField<'pg/text@1', boolean, boolean>>,
      ): Expression<{ codecId: 'pg/bool@1'; nullable: true }>;
    };
  };
  readonly hasAnyKeys: {
    readonly self: { readonly codecId: 'pg/hstore@1' };
    readonly impl: {
      (
        self: CodecExpression<'pg/hstore@1', false, CT>,
        keys: readonly string[] | Expression<ListScopeField<'pg/text@1', false, boolean>>,
      ): Expression<{ codecId: 'pg/bool@1'; nullable: false }>;
      (
        self: CodecExpression<'pg/hstore@1', boolean, CT>,
        keys: readonly string[] | Expression<ListScopeField<'pg/text@1', boolean, boolean>>,
      ): Expression<{ codecId: 'pg/bool@1'; nullable: true }>;
    };
  };
  readonly contains: {
    readonly self: { readonly codecId: 'pg/hstore@1' };
    readonly impl: {
      (
        self: CodecExpression<'pg/hstore@1', false, CT>,
        other: CodecExpression<'pg/hstore@1', false, CT>,
      ): Expression<{ codecId: 'pg/bool@1'; nullable: false }>;
      (
        self: CodecExpression<'pg/hstore@1', boolean, CT>,
        other: CodecExpression<'pg/hstore@1', boolean, CT>,
      ): Expression<{ codecId: 'pg/bool@1'; nullable: true }>;
    };
  };
  readonly containedIn: {
    readonly self: { readonly codecId: 'pg/hstore@1' };
    readonly impl: {
      (
        self: CodecExpression<'pg/hstore@1', false, CT>,
        other: CodecExpression<'pg/hstore@1', false, CT>,
      ): Expression<{ codecId: 'pg/bool@1'; nullable: false }>;
      (
        self: CodecExpression<'pg/hstore@1', boolean, CT>,
        other: CodecExpression<'pg/hstore@1', boolean, CT>,
      ): Expression<{ codecId: 'pg/bool@1'; nullable: true }>;
    };
  };
  readonly keys: {
    readonly self: { readonly codecId: 'pg/hstore@1' };
    readonly impl: {
      (
        self: CodecExpression<'pg/hstore@1', false, CT>,
      ): Expression<{
        codecId: 'pg/text@1';
        nullable: false;
        many: true;
        elementNullable: false;
      }>;
      (
        self: CodecExpression<'pg/hstore@1', boolean, CT>,
      ): Expression<{
        codecId: 'pg/text@1';
        nullable: true;
        many: true;
        elementNullable: false;
      }>;
    };
  };
  readonly values: {
    readonly self: { readonly codecId: 'pg/hstore@1' };
    readonly impl: {
      (
        self: CodecExpression<'pg/hstore@1', false, CT>,
      ): Expression<{ codecId: 'pg/text@1'; nullable: false; many: true; elementNullable: true }>;
      (
        self: CodecExpression<'pg/hstore@1', boolean, CT>,
      ): Expression<{ codecId: 'pg/text@1'; nullable: true; many: true; elementNullable: true }>;
    };
  };
  readonly toJsonb: {
    readonly self: { readonly codecId: 'pg/hstore@1' };
    readonly impl: {
      (
        self: CodecExpression<'pg/hstore@1', false, CT>,
      ): Expression<{ codecId: 'pg/jsonb@1'; nullable: false }>;
      (
        self: CodecExpression<'pg/hstore@1', boolean, CT>,
      ): Expression<{ codecId: 'pg/jsonb@1'; nullable: true }>;
    };
  };
};

/** {@link QueryOperationTypes} as a function of the contract's codec types, for a contract written in TypeScript. */
export interface QueryOperationTypesForCodecs extends QueryOperationTypesFunction {
  readonly queryOperationTypes: QueryOperationTypes<this['codecTypes']>;
}
