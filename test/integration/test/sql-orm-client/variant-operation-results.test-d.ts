import type { orm } from '@internal/sql-orm-client';
import { describe, expectTypeOf, test } from 'vitest';
import type { Contract } from './fixtures/polymorphism-update-defaults/generated/contract';

declare const db: ReturnType<typeof orm<Contract>>['public'];

describe('an operation on a field that only a variant has is nullable when the field or an argument can be null', () => {
  test("through the variant's own collection", () => {
    db.Feature.where((f) => {
      expectTypeOf(f.label.ilike('%a%').returnType.nullable).toEqualTypeOf<false>();
      expectTypeOf(f.label.ilike(f.title).returnType.nullable).toEqualTypeOf<false>();
      return f.label.ilike('%a%');
    });
    db.Bug.where((b) => {
      expectTypeOf(b.severity.ilike('%a%').returnType.nullable).toEqualTypeOf<true>();
      expectTypeOf(b.title.ilike('%a%').returnType.nullable).toEqualTypeOf<false>();
      expectTypeOf(b.title.ilike(b.severity).returnType.nullable).toEqualTypeOf<true>();
      return b.severity.ilike('%a%');
    });
  });

  test('through variant()', () => {
    db.Task.variant('feature').where((f) => {
      expectTypeOf(f.label.ilike('%a%').returnType.nullable).toEqualTypeOf<false>();
      expectTypeOf(f.label.ilike(f.title).returnType.nullable).toEqualTypeOf<false>();
      return f.label.ilike('%a%');
    });
    db.Task.variant('bug').where((b) => {
      expectTypeOf(b.severity.ilike('%a%').returnType.nullable).toEqualTypeOf<true>();
      expectTypeOf(b.title.ilike(b.severity).returnType.nullable).toEqualTypeOf<true>();
      return b.severity.ilike('%a%');
    });
  });
});
