import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { describe, expect, it } from 'vitest';
import { Collection } from '../src/collection';
import { checkCollectionClasses } from '../src/exports/index';
import polyContractJson from './fixtures/polymorphism/generated/contract.json' with {
  type: 'json',
};
import namespacesContractJson from './fixtures/polymorphism-namespaces/generated/contract.json' with {
  type: 'json',
};
import type { TestContract } from './helpers';
import { getTestContext } from './helpers';

class PostCollection extends Collection<TestContract, 'Post'> {}

const { contract } = getTestContext();
const poly = new PostgresContractSerializer().deserializeContract<Contract<SqlStorage>>(
  polyContractJson,
);

const namespaces = new PostgresContractSerializer().deserializeContract<Contract<SqlStorage>>(
  namespacesContractJson,
);

describe('checkCollectionClasses with several namespaces', () => {
  it('returns the classes for models of any namespace', () => {
    expect([
      ...checkCollectionClasses(namespaces, { Project: PostCollection, Owner: PostCollection }),
    ]).toEqual([
      ['Project', PostCollection],
      ['Owner', PostCollection],
    ]);
  });

  it('rejects a class for a variant model in any namespace, naming its base', () => {
    expect(() => checkCollectionClasses(namespaces, { Epic: PostCollection })).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message: "'Epic' is a variant of 'Task': register the collection class for 'Task'",
        meta: { method: 'orm', argument: 'collections', key: 'Epic', base: 'Task' },
      }),
    );
  });

  it('lists the models of every namespace for an unknown name, each once', () => {
    expect(() => checkCollectionClasses(namespaces, { Nope: PostCollection })).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message:
          "No model found for custom collection 'Nope'. Available models: Bug, Feature, Project, Task, Chore, Doc, Epic, Memo, Owner, Note",
      }),
    );
  });
});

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
    expect(() => checkCollectionClasses(poly, { Bug: PostCollection })).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message: "'Bug' is a variant of 'Task': register the collection class for 'Task'",
        why: "A collection class is registered for the base model; a variant is reached through it with variant('bug').",
        nextActions: [
          {
            kind: 'user-choice',
            label: "Register the class for 'Task': collections: { Task: ... }.",
          },
        ],
        meta: { method: 'orm', argument: 'collections', key: 'Bug', base: 'Task' },
      }),
    );
  });

  it('rejects a class for a variant model of another base the same way', () => {
    expect(() => checkCollectionClasses(poly, { Admin: PostCollection })).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message: "'Admin' is a variant of 'User': register the collection class for 'User'",
        why: "A collection class is registered for the base model; a variant is reached through it with variant('admin').",
        nextActions: [
          {
            kind: 'user-choice',
            label: "Register the class for 'User': collections: { User: ... }.",
          },
        ],
        meta: { method: 'orm', argument: 'collections', key: 'Admin', base: 'User' },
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
