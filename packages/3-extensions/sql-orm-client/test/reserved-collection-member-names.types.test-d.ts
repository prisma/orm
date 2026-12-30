import { describe, expectTypeOf, it } from 'vitest';
import type { CollectionBase, ReservedCollectionMemberName } from '../src/collection';
import type { TestContract } from './helpers';

describe('the names reserved for collection members', () => {
  it('include every member of the collection type, also one that exists only in the type (a member added after 8.0.0 is exempted here instead, see ADR 342)', () => {
    expectTypeOf<
      Exclude<
        Extract<keyof CollectionBase<TestContract, 'Post'>, string>,
        ReservedCollectionMemberName
      >
    >().toEqualTypeOf<never>();
  });
});
