import { describe, expect, it } from 'vitest';
import { Collection } from '../src/collection';
import { checkCollectionClasses } from '../src/exports/index';
import type { TestContract } from './helpers';
import { buildMixedPolyContract, getTestContext, withPatchedDomainModels } from './helpers';

class PostCollection extends Collection<TestContract, 'Post'> {}

const { contract } = getTestContext();

describe('checkCollectionClasses', () => {
  it('returns the classes by model name', () => {
    expect([
      ...checkCollectionClasses(contract, { Post: PostCollection, User: undefined }),
    ]).toEqual([['Post', PostCollection]]);
  });

  it('returns no classes when none are given', () => {
    expect(checkCollectionClasses(contract, undefined).size).toBe(0);
  });

  it('rejects a class for a model the contract does not have', () => {
    expect(() => checkCollectionClasses(contract, { NotAModel: PostCollection })).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message: expect.stringContaining("No model found for custom collection 'NotAModel'"),
      }),
    );
  });

  it('rejects a class for a variant model, naming its base', () => {
    const poly = buildMixedPolyContract();
    expect(() => checkCollectionClasses(poly, { Bug: PostCollection })).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message: "'Bug' is a variant of 'Task': register the collection class for 'Task'",
        why: "A collection class is registered for the base model; a variant is reached through it with variant('bug').",
        fix: "Register the class for 'Task': collections: { Task: ... }.",
        meta: { method: 'orm', argument: 'collections', key: 'Bug', base: 'Task' },
      }),
    );
  });

  it('reads the variant value from the namespace of the base, and leaves it out when the base is not found there', () => {
    const poly = withPatchedDomainModels(buildMixedPolyContract(), (models) => ({
      ...models,
      Bug: { ...(models['Bug'] as object), base: { model: 'Task', namespace: 'elsewhere' } },
    }));
    expect(() => checkCollectionClasses(poly, { Bug: PostCollection })).toThrow(
      expect.objectContaining({
        why: 'A collection class is registered for the base model; a variant is reached through it with variant(value).',
      }),
    );
  });

  it('rejects a value that is not a Collection class', () => {
    class NotACollection {}
    expect(() =>
      checkCollectionClasses(contract, {
        Post: NotACollection as unknown as typeof PostCollection,
      }),
    ).toThrow(/must be a Collection class/);
  });
});
