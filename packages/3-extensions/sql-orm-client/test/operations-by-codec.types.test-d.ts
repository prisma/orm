import type {
  ContractWithTypeMaps,
  TypeMapsPhantomKey,
  TypeMaps as TypeMapsType,
} from '@internal/sql-contract/types';
import type { CodecExpression, Expression } from '@internal/sql-relational-core/expression';
import type { QueryOperationTypes as PostgresOperations } from '@internal/target-postgres/operation-types';
import { describe, expectTypeOf, test } from 'vitest';
import type {
  CodecField,
  ModelAccessor,
  ModelCallbackTools,
  Orderable,
} from '../src/exports/index';
import type {
  AggregateTypes,
  CodecTypes,
  Contract,
  FieldInputTypes,
  FieldOutputTypes,
  StorageColumnInputTypes,
  StorageColumnTypes,
} from './fixtures/generated/contract';

type Float = Expression<{ codecId: 'pg/float8@1'; nullable: false }>;
type Text = Expression<{ codecId: 'pg/text@1'; nullable: false }>;

type NumberDistance = {
  readonly distance: {
    readonly self: { readonly codecId: 'pg/int4@1' };
    readonly impl: (
      self: CodecExpression<'pg/int4@1', boolean, CodecTypes>,
      other: number,
    ) => Float;
  };
  readonly gap: {
    readonly self: { readonly codecId: 'pg/int4@1' };
    readonly impl: (
      self: CodecExpression<'pg/int4@1', boolean, CodecTypes>,
    ) => Expression<{ codecId: 'pg/float8@1'; nullable: true }>;
  };
};

type TextDistance = {
  readonly distance: {
    readonly self: { readonly codecId: 'pg/text@1' };
    readonly impl: (self: CodecExpression<'pg/text@1', boolean, CodecTypes>, other: string) => Text;
  };
};

type WithOperations<Operations extends Record<string, unknown>> = ContractWithTypeMaps<
  Omit<Contract, TypeMapsPhantomKey>,
  TypeMapsType<
    CodecTypes,
    Operations,
    FieldOutputTypes,
    FieldInputTypes,
    StorageColumnTypes,
    StorageColumnInputTypes,
    AggregateTypes
  >
>;

type TwoPackages = WithOperations<PostgresOperations<CodecTypes> | NumberDistance | TextDistance>;

declare const post: ModelAccessor<TwoPackages, 'Post'>;
declare const tools: ModelCallbackTools<TwoPackages, 'Post'>;

describe('one operation name from two packages, on different codecs', () => {
  test('is a method of each field, with the signature of its own codec', () => {
    expectTypeOf(post.views.distance).parameters.toEqualTypeOf<[other: number]>();
    expectTypeOf(post.title.distance).parameters.toEqualTypeOf<[other: string]>();
    expectTypeOf(post.views.distance(3)).toEqualTypeOf<
      CodecField<TwoPackages, 'pg/float8@1', false>
    >();
    expectTypeOf(post.views.gap()).toEqualTypeOf<CodecField<TwoPackages, 'pg/float8@1', true>>();
  });

  test('leaves every other method of the target on the field', () => {
    expectTypeOf(post.title.ilike('%x%')).toEqualTypeOf<
      CodecField<TwoPackages, 'pg/bool@1', false>
    >();
  });

  test('is one fns function with each package signature as an overload', () => {
    expectTypeOf(tools.fns.distance(post.views, 3)).toEqualTypeOf<Float & Orderable>();
    expectTypeOf(tools.fns.distance(post.title, 'x')).toEqualTypeOf<Text & Orderable>();
    // @ts-expect-error a text column takes the text overload's argument
    tools.fns.distance(post.title, 3);
  });
});

type IntersectedOperations = WithOperations<PostgresOperations<CodecTypes> & NumberDistance>;

declare const oldPost: ModelAccessor<IntersectedOperations, 'Post'>;
declare const oldTools: ModelCallbackTools<IntersectedOperations, 'Post'>;

describe('a contract.d.ts emitted with & before this change', () => {
  test('keeps its field methods and fns', () => {
    expectTypeOf(oldPost.views.distance).parameters.toEqualTypeOf<[other: number]>();
    expectTypeOf(oldPost.title.ilike('%x%')).toEqualTypeOf<
      CodecField<IntersectedOperations, 'pg/bool@1', false>
    >();
    expectTypeOf(oldTools.fns.distance(oldPost.views, 3)).toEqualTypeOf<Float & Orderable>();
  });
});
