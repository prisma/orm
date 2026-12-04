import { readFileSync } from 'node:fs';
import type { SqlAggregateDescriptor } from '@internal/sql-relational-core/aggregate-descriptor-registry';
import { buildSqlAggregateDescriptorRegistry } from '@internal/sql-relational-core/aggregate-descriptor-registry';
import { AggregateExpr } from '@internal/sql-relational-core/ast';
import type { ExecutionContext } from '@internal/sql-relational-core/query-lane-context';
import { describe, expect, expectTypeOf, it } from 'vitest';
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
  'deleteFirst',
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
  'updateFirst',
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
  '_row',
];

const membersOnlyInTheType = ['_row'];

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

    expect(
      [...reservedCollectionMemberNames].filter(
        (name) => !membersOnlyInTheType.includes(name) && !(name in posts),
      ),
    ).toEqual([]);
    expectTypeOf<Collection<TestContract, 'Post'>>().toHaveProperty('_row');
  });
});

const { version: rootVersion } = JSON.parse(
  readFileSync(new URL('../../../../package.json', import.meta.url), 'utf8'),
) as { version: string };

function unreservedMemberAdvice(version: string): string {
  return version.startsWith('8.0.0-')
    ? 'Every member of a collection must be in reservedCollectionMemberNames. Until 8.0.0 is released, add each new collection member to that list.'
    : 'A member added after 8.0.0 must not go on reservedCollectionMemberNames: that would refuse every extension that already contributes an aggregate operation with its name. Make it a method, not a field, have our own code call its implementation directly, change this test and reserved-collection-member-names.types.test-d.ts so the new member is not required on reservedCollectionMemberNames, and follow ADR 342, section "An extension\'s aggregate operation keeps its name".';
}

describe('every member of a collection', () => {
  it('is reserved', () => {
    const unreserved = membersOf(liveCollection(contextWith([]))).filter(
      (name) => !reservedCollectionMemberNames.has(name),
    );

    expect(unreserved, unreservedMemberAdvice(rootVersion)).toEqual([]);
  });

  it('tells the author to reserve a new member before 8.0.0, and not to after it', () => {
    expect({
      candidate: unreservedMemberAdvice('8.0.0-rc.25'),
      release: unreservedMemberAdvice('8.0.0'),
      laterCandidate: unreservedMemberAdvice('8.1.0-rc.1'),
    }).toEqual({
      candidate: expect.stringContaining(
        'Until 8.0.0 is released, add each new collection member to that list.',
      ),
      release: expect.stringContaining(
        'A member added after 8.0.0 must not go on reservedCollectionMemberNames',
      ),
      laterCandidate: expect.stringContaining(
        'A member added after 8.0.0 must not go on reservedCollectionMemberNames',
      ),
    });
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
    const context = contextWith([operationNamed('addedLater')]);
    const [posts, refinement] = withMemberAddedLater(
      'addedLater',
      () => 'ours',
      () => [
        orm({ runtime: createMockRuntime(), context }).public.Post,
        new Collection({ runtime: createMockRuntime(), context }, 'Post', {
          namespaceId: 'public',
          state: emptyTableState(context.contract, 'posts'),
          includeRefinementMode: true,
        }),
      ],
    );

    expect(() => Reflect.apply(Reflect.get(posts, 'addedLater'), posts, [])).toThrow(
      expect.objectContaining({
        code: 'ORM.INCLUDE_INVALID',
        meta: { action: 'addedLater()' },
      }),
    );
    expect(Reflect.apply(Reflect.get(refinement, 'addedLater'), refinement, [])).toEqual({
      kind: 'includeScalar',
      fn: 'addedLater',
      state: refinement.state,
    });
  });

  it.each([
    'valueOf',
    'toString',
    'toLocaleString',
    'hasOwnProperty',
    'isPrototypeOf',
    'propertyIsEnumerable',
    'then',
  ])('named %s, a member every object or promise has, is refused at composition', (operation) => {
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
