import { describe, expectTypeOf, test } from 'vitest';
import type { CollectionMembers } from '../src/collection-members';

interface Base {
  where(filter: string): Base;
  addedLater(input: string): string;
}

interface Reducers {
  readonly addedLater: () => number;
  readonly headcount: () => number;
}

describe('a collection type', () => {
  test('keeps every member of the class when none was added after the reserved list', () => {
    expectTypeOf<CollectionMembers<Base, Reducers, never>>().toEqualTypeOf<Base>();
  });

  test('gives a reducer named like a member added after the list the reducer signature alone', () => {
    type Surface = CollectionMembers<Base, Reducers, 'addedLater'> & Reducers;

    expectTypeOf<Surface['addedLater']>().toEqualTypeOf<() => number>();
    expectTypeOf<Surface['where']>().toEqualTypeOf<Base['where']>();
    expectTypeOf<Surface['headcount']>().toEqualTypeOf<() => number>();
  });

  test('keeps a member added after the list when no reducer takes its name', () => {
    type Surface = CollectionMembers<Base, Omit<Reducers, 'addedLater'>, 'addedLater'> &
      Omit<Reducers, 'addedLater'>;

    expectTypeOf<Surface['addedLater']>().toEqualTypeOf<Base['addedLater']>();
  });
});
