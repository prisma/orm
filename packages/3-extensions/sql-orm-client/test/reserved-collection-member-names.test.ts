import type { SqlAggregateDescriptor } from '@internal/sql-relational-core/aggregate-descriptor-registry';
import { buildSqlAggregateDescriptorRegistry } from '@internal/sql-relational-core/aggregate-descriptor-registry';
import { AggregateExpr } from '@internal/sql-relational-core/ast';
import type { ExecutionContext } from '@internal/sql-relational-core/query-lane-context';
import { describe, expect, it } from 'vitest';
import {
  Collection,
  collectionMembersExtensionsMayTake,
  reservedCollectionMemberNames,
} from '../src/collection';
import { orm } from '../src/orm';
import { createMockRuntime, emptyTableState, getTestContext, type TestContract } from './helpers';

const namesReservedIn80 = [
  'aggregate',
  'all',
  'combine',
  'constructor',
  'create',
  'createAll',
  'createAndCount',
  'cursor',
  'delete',
  'deleteAll',
  'deleteAndCount',
  'distinct',
  'distinctOn',
  'first',
  'firstOrThrow',
  'forKeyShare',
  'forNoKeyUpdate',
  'forShare',
  'forUpdate',
  'fragment',
  'groupBy',
  'include',
  'limit',
  'offset',
  'orderBy',
  'prepared',
  'select',
  'update',
  'updateAll',
  'updateAndCount',
  'upsert',
  'using',
  'variant',
  'where',
  'whereUnique',
  'with',
  'ctx',
  'contract',
  'modelName',
  'tableName',
  'namespaceId',
  'state',
  'registry',
  'includeRefinementMode',
];

function contextWith(
  descriptors: readonly SqlAggregateDescriptor[],
): ExecutionContext<TestContract> {
  const base = getTestContext();
  return {
    ...base,
    aggregateDescriptors: buildSqlAggregateDescriptorRegistry(descriptors, base.codecDescriptors),
  };
}

function operationNamed(operation: string): SqlAggregateDescriptor {
  return {
    operation,
    input: { kind: 'any' },
    output: { kind: 'codec', codecId: 'pg/int8@1' },
    nullable: false,
    emptyResultWire: '0',
    lower: ({ expr }) => new AggregateExpr('count', expr),
  };
}

function liveCollection(context: ExecutionContext<TestContract>) {
  return new Collection({ runtime: createMockRuntime(), context }, 'Post', {
    namespaceId: 'public',
    state: emptyTableState(context.contract, 'posts'),
  });
}

function withMemberAddedLater<R>(name: string, member: () => unknown, run: () => R): R {
  Object.defineProperty(Collection.prototype, name, {
    value: member,
    writable: true,
    configurable: true,
  });
  try {
    return run();
  } finally {
    Reflect.deleteProperty(Collection.prototype, name);
  }
}

function membersOf(collection: object): string[] {
  return [
    ...Object.getOwnPropertyNames(Collection.prototype),
    ...Object.getOwnPropertyNames(collection),
  ];
}

describe('the names reserved for collection members', () => {
  it('are exactly the members collections have in 8.0, so no name is added or moved to them', () => {
    expect([...reservedCollectionMemberNames].sort()).toEqual([...namesReservedIn80].sort());
  });

  it('are all still members of a collection', () => {
    const posts = liveCollection(contextWith([]));

    expect([...reservedCollectionMemberNames].filter((name) => !(name in posts))).toEqual([]);
  });
});

function namesThatAreNotMethodsOfTheClass(
  names: readonly string[],
  collection: object,
): readonly string[] {
  return names.filter(
    (name) =>
      Object.hasOwn(collection, name) ||
      typeof Object.getOwnPropertyDescriptor(Collection.prototype, name)?.value !== 'function',
  );
}

describe('the members an extension may take', () => {
  it('are all members of a collection', () => {
    const posts = liveCollection(contextWith([]));
    const mayTake: readonly string[] = collectionMembersExtensionsMayTake;

    expect(mayTake.filter((name) => !(name in posts))).toEqual([]);
  });

  it('are not reserved', () => {
    const mayTake: readonly string[] = collectionMembersExtensionsMayTake;

    expect(mayTake.filter((name) => reservedCollectionMemberNames.has(name))).toEqual([]);
  });

  it('are all methods of the class, never instance fields, which the reducer installer would skip as owned names', () => {
    const posts = liveCollection(contextWith([]));

    expect(namesThatAreNotMethodsOfTheClass(collectionMembersExtensionsMayTake, posts)).toEqual([]);
  });

  it('refuse an instance field', () => {
    const posts = liveCollection(contextWith([]));
    Object.defineProperty(posts, 'addedField', { value: 1, enumerable: true });

    expect(namesThatAreNotMethodsOfTheClass(['addedField'], posts)).toEqual(['addedField']);
    expect(
      withMemberAddedLater(
        'addedLater',
        () => 'ours',
        () => namesThatAreNotMethodsOfTheClass(['addedLater'], posts),
      ),
    ).toEqual([]);
  });
});

describe('every member of a collection', () => {
  it('is reserved or listed as one an extension may take', () => {
    const added: readonly string[] = collectionMembersExtensionsMayTake;
    const unlisted = membersOf(liveCollection(contextWith([]))).filter(
      (name) => !reservedCollectionMemberNames.has(name) && !added.includes(name),
    );

    expect(
      unlisted,
      'Add each new collection member to collectionMembersExtensionsMayTake, never to the reserved names. A contributed aggregate operation of that name then takes the name on that client, and the new member is not reachable there. Make the member a method that delegates to a #private implementation, and call the private one from our code; keep new state in #private fields.',
    ).toEqual([]);
  });

  it('on neither list is reported', () => {
    const unlisted = withMemberAddedLater(
      'addedLater',
      () => 'ours',
      () => {
        const added: readonly string[] = collectionMembersExtensionsMayTake;
        return membersOf(liveCollection(contextWith([]))).filter(
          (name) => !reservedCollectionMemberNames.has(name) && !added.includes(name),
        );
      },
    );

    expect(unlisted).toEqual(['addedLater']);
  });
});

describe('a contributed aggregate operation', () => {
  it('named like a reserved member is refused at composition', () => {
    const context = contextWith([operationNamed('where')]);

    expect(() => orm({ runtime: createMockRuntime(), context })).toThrow(
      expect.objectContaining({
        code: 'ORM.AGGREGATE_OPERATION_RESERVED',
        meta: { operation: 'where' },
      }),
    );
  });

  it('named like a member added after the reserved list is installed and takes the name', () => {
    const ours = () => 'ours';
    const posts = withMemberAddedLater('addedLater', ours, () => {
      const context = contextWith([operationNamed('addedLater')]);
      return orm({ runtime: createMockRuntime(), context }).public.Post;
    });

    const member: unknown = Reflect.get(posts, 'addedLater');
    expect(Object.hasOwn(posts, 'addedLater')).toBe(true);
    expect(typeof member).toBe('function');
    expect(member).not.toBe(ours);
  });

  it('named like an Object.prototype member is installed and takes the name', () => {
    const posts = orm({
      runtime: createMockRuntime(),
      context: contextWith([operationNamed('valueOf')]),
    }).public.Post;

    expect(Object.hasOwn(posts, 'valueOf')).toBe(true);
    expect(Reflect.get(posts, 'valueOf')).not.toBe(Object.prototype.valueOf);
  });

  it('gives way to a custom class member when the base gains a member of that name later', () => {
    class PostCollection extends Collection<TestContract, 'Post'> {
      addedLater() {
        return 'custom';
      }
    }
    class FeaturedPostCollection extends PostCollection {}
    const results = withMemberAddedLater(
      'addedLater',
      () => 'ours',
      () =>
        [PostCollection, FeaturedPostCollection].map((Post) => {
          const posts = orm({
            runtime: createMockRuntime(),
            context: contextWith([operationNamed('addedLater')]),
            collections: { Post },
          }).public.Post;
          return Reflect.apply(Reflect.get(posts, 'addedLater'), posts, []);
        }),
    );

    expect(results).toEqual(['custom', 'custom']);
  });

  it('gives way to a member a custom collection class declares', () => {
    class PostCollection extends Collection<TestContract, 'Post'> {
      headcount() {
        return 'custom';
      }
    }
    const context = contextWith([operationNamed('headcount')]);
    const posts = orm({
      runtime: createMockRuntime(),
      context,
      collections: { Post: PostCollection },
    }).public.Post;

    expect(posts.headcount()).toBe('custom');
  });
});
