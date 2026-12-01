import { expectTypeOf, test } from 'vitest';
import type postgres from '../src/exports/runtime';
import type { updateExpressionContract } from './fixtures/update-expression-contract';

declare const db: ReturnType<typeof postgres<typeof updateExpressionContract>>;

test('preserves array element nullability on model and SQL fields', async () => {
  const counter = db.orm.public.AtomicCounter.whereUnique({ id: 1 });
  const result = await counter.select('tags', 'looseTags').updateOrThrow((fields) => ({
    tags: fields.tags,
    looseTags: fields.tags,
  }));
  expectTypeOf(result).not.toBeAny();
  expectTypeOf(result).toEqualTypeOf<{
    tags: readonly string[];
    looseTags: readonly (string | null)[];
  }>();
  // @ts-expect-error nullable elements cannot enter a strict array field
  counter.update((fields) => ({ tags: fields.looseTags }));
  // @ts-expect-error an array expression cannot enter a scalar field with the same codec
  counter.update((fields) => ({ label: fields.tags }));
  // @ts-expect-error a scalar expression cannot enter an array field with the same codec
  counter.update((fields) => ({ tags: fields.label }));
  db.sql.public.AtomicCounter.select((fields) => {
    expectTypeOf(fields.tags.returnType.elementNullable).toEqualTypeOf<false>();
    expectTypeOf(fields.looseTags.returnType.elementNullable).toEqualTypeOf<true>();
    return { tags: fields.tags, looseTags: fields.looseTags };
  });
});
