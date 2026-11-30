import type { SqlAggregateDescriptor } from '@internal/sql-relational-core/aggregate-descriptor-registry';
import { buildSqlAggregateDescriptorRegistry } from '@internal/sql-relational-core/aggregate-descriptor-registry';
import { AggregateExpr } from '@internal/sql-relational-core/ast';
import type { ExecutionContext } from '@internal/sql-relational-core/query-lane-context';
import { describe, expect, it } from 'vitest';
import { Collection, reservedCollectionMemberNames } from '../src/collection';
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

describe('every member of a collection', () => {
  it('is reserved', () => {
    const unreserved = membersOf(liveCollection(contextWith([]))).filter(
      (name) => !reservedCollectionMemberNames.has(name),
    );

    expect(
      unreserved,
      'Every member of a collection must be in reservedCollectionMemberNames. Until 8.0.0 is released, add each new collection member to that list.',
    ).toEqual([]);
  });

  it('that is not reserved is reported', () => {
    const unreserved = withMemberAddedLater(
      'addedLater',
      () => 'ours',
      () =>
        membersOf(liveCollection(contextWith([]))).filter(
          (name) => !reservedCollectionMemberNames.has(name),
        ),
    );

    expect(unreserved).toEqual(['addedLater']);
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

  it.each([
    'valueOf',
    'toString',
    'toLocaleString',
    'hasOwnProperty',
    'isPrototypeOf',
    'propertyIsEnumerable',
  ])('named %s, a member every object inherits, is refused at composition', (operation) => {
    const context = contextWith([operationNamed(operation)]);

    expect(() => orm({ runtime: createMockRuntime(), context })).toThrow(
      expect.objectContaining({
        code: 'ORM.AGGREGATE_OPERATION_RESERVED',
        meta: { operation },
      }),
    );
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
