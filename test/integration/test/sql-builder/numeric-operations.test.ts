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
        .public.users.select('next', (f, fns) => fns.add(f.invited_by_id, 1))
        .orderBy('id')
        .build(),
    );

    expectTypeOf(rows).toEqualTypeOf<{ next: number | null }[]>();
    expect(rows).toEqual([{ next: null }, { next: 2 }, { next: 2 }, { next: 3 }]);
  });

  it('filters on an operation in a where and sets a column from one in an update', async () => {
    await runtime().query(
      db()
        .public.posts.update((f, fns) => ({ views: fns.add(f.views, 5) }))
        .where((f, fns) => fns.lt(fns.multiply(f.views, 2), 50))
        .build(),
    );
    const rows = await runtime().query(db().public.posts.select('views').orderBy('id').build());

    expect(rows).toEqual([{ views: 100 }, { views: 50 }, { views: 200 }, { views: 15 }]);
  });
});
