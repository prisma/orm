import { describe, expect, expectTypeOf, it } from 'vitest';
import { setupIntegrationTest, timeouts } from './setup';

describe('integration: numeric operations', { timeout: timeouts.databaseOperation }, () => {
  const { db, runtime } = setupIntegrationTest();

  it('computes the four operations and nested calls in a select', async () => {
    const rows = await runtime().query(
      db()
        .public.posts.select((f, fns) => ({
          added: fns.add(f.views, 1),
          subtracted: fns.subtract(f.views, f.user_id),
          multiplied: fns.multiply(f.views, 2),
          divided: fns.divide(f.views, 3),
          nested: fns.multiply(fns.add(f.views, 1), 2),
          grouped: fns.subtract(f.views, fns.subtract(f.views, 1)),
        }))
        .where((f, fns) => fns.eq(f.id, 1))
        .build(),
    );

    expectTypeOf(rows).toEqualTypeOf<
      {
        added: number;
        subtracted: number;
        multiplied: number;
        divided: number;
        nested: number;
        grouped: number;
      }[]
    >();
    expect(rows).toEqual([
      { added: 101, subtracted: 99, multiplied: 200, divided: 33, nested: 202, grouped: 1 },
    ]);
  });

  it('returns null when a side is null', async () => {
    const rows = await runtime().query(
      db()
        .public.users.select('id')
        .select('next', (f, fns) => fns.add(f.invited_by_id, 1))
        .orderBy('id')
        .build(),
    );

    expectTypeOf(rows).toEqualTypeOf<{ id: number; next: number | null }[]>();
    expect(rows).toEqual([
      { id: 1, next: null },
      { id: 2, next: 2 },
      { id: 3, next: 2 },
      { id: 4, next: 3 },
    ]);
  });

  it('filters on an operation in a where', async () => {
    const rows = await runtime().query(
      db()
        .public.posts.select('id')
        .where((f, fns) => fns.gt(fns.multiply(f.views, 2), 150))
        .orderBy('id')
        .build(),
    );

    expect(rows).toEqual([{ id: 1 }, { id: 3 }]);
  });

  it('sets a column from an operation in an update', async () => {
    await runtime().query(
      db()
        .public.posts.update((f, fns) => ({ views: fns.add(f.views, 5) }))
        .where((f, fns) => fns.eq(f.id, 4))
        .build(),
    );
    const rows = await runtime().query(
      db()
        .public.posts.select('id', 'views')
        .where((f, fns) => fns.eq(f.id, 4))
        .build(),
    );

    expect(rows).toEqual([{ id: 4, views: 15 }]);
  });
});
