import type { Contract } from '@internal/contract/types';
import type {
  ExtractTypeMapsFromContract,
  SqlStorage,
  TypeMapsPhantomKey,
} from '@internal/sql-contract/types';
import { describe, expectTypeOf, test } from 'vitest';
import type { Collection, CollectionBase } from '../src/collection';
import type {
  AggregateIncludeReducers,
  CollectionTypeState,
  MemberAnExtensionMayTake,
} from '../src/types';
import type { TestContract } from './helpers';

declare module '../src/collection' {
  interface CollectionBase<
    TContract extends Contract<SqlStorage>,
    ModelName extends string,
    Row,
    State extends CollectionTypeState,
  > {
    readonly typedLater: MemberAnExtensionMayTake<
      TContract,
      'typedLater',
      (label: string) => string
    >;
  }
}

type TestTypeMaps = ExtractTypeMapsFromContract<TestContract>;

type WithAddedLaterTypeMaps = Omit<TestTypeMaps, 'aggregateTypes'> & {
  readonly aggregateTypes: TestTypeMaps['aggregateTypes'] & {
    readonly typedLater: {
      readonly byCodec: Record<never, never>;
      readonly withoutInput: { readonly output: 'pg/int8@1'; readonly nullable: false };
    };
  };
};

type WithAddedLater = Omit<TestContract, TypeMapsPhantomKey> & {
  readonly [K in TypeMapsPhantomKey]?: WithAddedLaterTypeMaps;
};

type Reducer = AggregateIncludeReducers<WithAddedLater, 'Post'>['typedLater'];

declare const posts: Collection<WithAddedLater, 'Post'>;
declare const plainPosts: Collection<TestContract, 'Post'>;

describe('a collection member added after 8.0, on the real Collection type', () => {
  test('keeps its signature where no operation takes its name', () => {
    expectTypeOf(plainPosts.typedLater).toEqualTypeOf<(label: string) => string>();
  });

  test('has the reducer signature alone where an operation takes its name', () => {
    expectTypeOf(posts.typedLater).toEqualTypeOf<Reducer>();
  });

  test('keeps the reducer signature after a chain', () => {
    const chained = posts
      .where((p) => p.title.eq('x'))
      .orderBy((p) => p.id.asc())
      .include('comments');

    expectTypeOf(chained.typedLater).toEqualTypeOf<Reducer>();
  });

  test('is still a CollectionBase', () => {
    expectTypeOf(posts).toExtend<CollectionBase<WithAddedLater, 'Post'>>();
  });
});
