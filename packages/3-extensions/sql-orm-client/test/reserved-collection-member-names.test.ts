import type { SqlAggregateDescriptor } from '@internal/sql-relational-core/aggregate-descriptor-registry';
import { buildSqlAggregateDescriptorRegistry } from '@internal/sql-relational-core/aggregate-descriptor-registry';
import { AggregateExpr } from '@internal/sql-relational-core/ast';
import type { ExecutionContext } from '@internal/sql-relational-core/query-lane-context';
import { describe, expect, it } from 'vitest';
import { Collection, reservedCollectionMemberNames } from '../src/collection';
import { orm } from '../src/orm';
import { createMockRuntime, emptyTableState, getTestContext, type TestContract } from './helpers';

const membersAnExtensionMayTake: readonly string[] = [];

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

describe('the names reserved for collection members', () => {
  it('are all still members of a collection', () => {
    const posts = liveCollection(contextWith([]));

    expect([...reservedCollectionMemberNames].filter((name) => !(name in posts))).toEqual([]);
  });

  it('cover every member of a collection, or the member is one an extension may take', () => {
    const posts = liveCollection(contextWith([]));
    const members = [
      ...Object.getOwnPropertyNames(Collection.prototype),
      ...Object.getOwnPropertyNames(posts),
    ];
    const unlisted = members.filter((name) => !reservedCollectionMemberNames.has(name));

    expect(
      unlisted,
      'These collection members are not reserved, so a contributed aggregate operation of the same name takes the name on the collection and the member is not reachable there. Check that our code never calls it through a collection, then list it in membersAnExtensionMayTake.',
    ).toEqual(membersAnExtensionMayTake);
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
