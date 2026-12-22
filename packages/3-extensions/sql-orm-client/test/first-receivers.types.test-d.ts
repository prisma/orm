import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import { describe, expectTypeOf, test } from 'vitest';
import { Collection } from '../src/collection';
import type { CollectionRowOf } from '../src/collection-types';
import type { ShorthandWhereFilter } from '../src/types';
import type { Contract as PolyContract } from './fixtures/polymorphism/generated/contract';
import type { TestContract } from './helpers';

declare const flag: boolean;
declare const title: string | undefined;
declare const tasks: Collection<PolyContract, 'Task'>;
declare const posts: Collection<TestContract, 'Post'>;

const bugs = tasks.variant('bug');
const either = flag ? bugs : tasks;
type EitherRow = CollectionRowOf<typeof bugs> | CollectionRowOf<typeof tasks>;

test('where takes an object filter on a conditional between a collection and its variant', () => {
  either.where({ title: 'x' });
  // @ts-expect-error severity is a field of the variant, which only one branch is narrowed to
  either.where({ severity: 'high' });
});

describe('first and firstOrThrow on a conditional between a collection and its variant', () => {
  test('take no filter, a callback, an object and a configure callback', async () => {
    expectTypeOf(await either.first()).toEqualTypeOf<EitherRow | null>();
    expectTypeOf(await either.firstOrThrow()).toEqualTypeOf<EitherRow>();
    expectTypeOf(
      await either.first((task) => task.title.eq('x')),
    ).toEqualTypeOf<EitherRow | null>();
    expectTypeOf(await either.first({ title: 'x' })).toEqualTypeOf<EitherRow | null>();
    expectTypeOf(await either.first(undefined, () => {})).toEqualTypeOf<EitherRow | null>();
    expectTypeOf(await either.first({ title: 'x' }, () => {})).toEqualTypeOf<EitherRow | null>();
    either.firstOrThrow({ title: 'x' });
    either.firstOrThrow(
      (task) => task.title.eq('x'),
      () => {},
    );
  });

  test('the prepared forms do too', () => {
    either.prepared.first();
    either.prepared.first((task) => task.title.eq('x'));
    either.prepared.first({ title: 'x' });
    either.prepared.first(undefined, () => {});
    either.prepared.firstOrThrow({ title: 'x' }, () => {});
  });

  test('a variant chosen inside with', async () => {
    expectTypeOf(
      await tasks.with((q) => flag && q.variant('bug')).first(),
    ).toEqualTypeOf<EitherRow | null>();
  });

  test('still refuse a value that may be undefined', () => {
    // @ts-expect-error title may be undefined
    either.first({ title });
    // @ts-expect-error title may be undefined
    either.firstOrThrow({ title });
    // @ts-expect-error title may be undefined
    either.prepared.first({ title });
  });
});

describe('first and firstOrThrow in a helper generic over the contract and the model', () => {
  test('take no filter, a callback, a filter and a configure callback', () => {
    function latest<T extends Contract<SqlStorage>, M extends string>(rows: Collection<T, M>) {
      rows.firstOrThrow();
      rows.first(undefined, () => {});
      rows.prepared.first();
      rows.prepared.first(undefined, () => {});
      return rows.first();
    }
    expectTypeOf(latest(posts)).not.toBeAny();

    function matching<M extends 'Post' | 'User'>(
      rows: Collection<TestContract, M>,
      filter: ShorthandWhereFilter<TestContract, never, M>,
    ) {
      rows.prepared.first(filter);
      rows.firstOrThrow(filter, () => {});
      return rows.first(filter);
    }
    expectTypeOf(matching<'Post'>).not.toBeAny();
  });
});

describe('first and firstOrThrow in a class body', () => {
  class PostCollection extends Collection<TestContract, 'Post'> {
    firstWithAuthor() {
      return this.include('author').first();
    }

    firstTitledWithAuthor(wanted: string) {
      return this.include('author').first({ title: wanted });
    }

    firstMatchingWithAuthor(wanted: string) {
      return this.include('author').first((post) => post.title.eq(wanted));
    }
  }
  const library: PostCollection = Object.create(PostCollection.prototype);

  test('return the row with what the chain included', () => {
    type Row = NonNullable<Awaited<ReturnType<typeof library.firstWithAuthor>>>;
    expectTypeOf<Row>().toHaveProperty('author');
    expectTypeOf(library.firstTitledWithAuthor('x')).resolves.toEqualTypeOf<Row | null>();
    expectTypeOf(library.firstMatchingWithAuthor('x')).resolves.toEqualTypeOf<Row | null>();
  });

  test('ReturnType is the row', () => {
    expectTypeOf<Awaited<ReturnType<typeof posts.firstOrThrow>>>().toEqualTypeOf<
      CollectionRowOf<typeof posts>
    >();
  });
});
