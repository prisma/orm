import { expectTypeOf, test } from 'vitest';
import type {
  Expression,
  ListScopeField,
  RawSqlBuilder,
  ScalarListExpression,
  ScopeField,
  StorageColumnScopeField,
} from '../src/expression';

type ListColumn<E extends boolean> = {
  readonly codecId: 'pg/text@1';
  readonly nullable: false;
  readonly many: { readonly elementNullable: E };
};

type Flat<T> = { [K in keyof T]: T[K] };

declare const rawBuilder: RawSqlBuilder;

test('a list scope field cannot leave out elementNullable', () => {
  expectTypeOf<{
    codecId: 'pg/text@1';
    nullable: false;
    many: true;
  }>().not.toExtend<ListScopeField>();
  expectTypeOf<ListScopeField>().toExtend<ScopeField>();
});

test('a list column scope field is a list scope field with the column element nullability', () => {
  expectTypeOf<Flat<StorageColumnScopeField<ListColumn<true>>>>().toEqualTypeOf<
    ListScopeField<'pg/text@1', false, true>
  >();
  expectTypeOf<Flat<StorageColumnScopeField<ListColumn<false>>>>().toEqualTypeOf<
    ListScopeField<'pg/text@1', false, false>
  >();
});

test('a column with a boolean many is not a list column', () => {
  expectTypeOf<
    Flat<StorageColumnScopeField<{ codecId: 'pg/text@1'; nullable: false; many: true }>>
  >().toEqualTypeOf<{ codecId: 'pg/text@1'; nullable: false }>();
});

test('a scalar list expression returns a list scope field', () => {
  expectTypeOf<ScalarListExpression<'pg/text@1', true, false>>().toEqualTypeOf<
    Expression<ListScopeField<'pg/text@1', true, false>>
  >();
});

test('a raw expression declared as a list returns a list scope field', () => {
  const raw = rawBuilder.returns({
    codecId: 'pg/text@1',
    many: { elementNullable: true },
  });
  expectTypeOf(raw).toEqualTypeOf<Expression<ListScopeField<'pg/text@1', false, true>>>();
});
