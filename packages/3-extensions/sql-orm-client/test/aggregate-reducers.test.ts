import type { SqlAggregateDescriptor } from '@internal/sql-relational-core/aggregate-descriptor-registry';
import { AggregateExpr } from '@internal/sql-relational-core/ast';
import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import { buildSqlAggregateDescriptorRegistry } from '@internal/sql-relational-core/family-wiring';
import { describe, expect, it } from 'vitest';
import { Collection } from '../src/collection';
import { createMockRuntime, getTestContext, type TestContract } from './helpers';

type Context = ExecutionContext<TestContract>;
const operation = (name: string): SqlAggregateDescriptor => ({
  operation: name,
  input: { kind: 'any' },
  output: { kind: 'codec', codecId: 'pg/int8@1' },
  nullable: false,
  emptyResultWire: '0',
  lower: ({ expr }) => new AggregateExpr('count', expr),
});

function contextWith(...names: string[]): Context {
  const base = getTestContext();
  return {
    ...base,
    aggregateDescriptors: buildSqlAggregateDescriptorRegistry(
      names.map(operation),
      base.codecDescriptors,
    ),
  };
}

type Reducer = (field?: string) => unknown;
type Members = Record<string, Reducer>;

/** A collection as `new` makes it, and one that a query derives from it. */
function collectionsOf(Class: typeof Collection, context: Context) {
  const constructed = new Class({ runtime: createMockRuntime(), context }, 'Post', {
    namespaceId: 'public',
    includeRefinementMode: true,
  });
  return { constructed, derived: constructed.limit(1) };
}

const members = (collection: object) => collection as unknown as Members;
const context = contextWith('tally', 'headcount');

class Posts extends Collection<TestContract, 'Post'> {
  headcount(): string {
    return 'a method of the class';
  }
}
class PublishedPosts extends Posts {
  readonly tally = 'a field of the class';
}

describe.each(['constructed', 'derived'] as const)('the reducers of a %s collection', (which) => {
  it('reduce it, also when taken off it, and stay the same function', () => {
    const posts = collectionsOf(Collection, context)[which];
    const { tally, headcount } = members(posts);

    expect([tally?.(), headcount?.()]).toEqual([
      { kind: 'includeScalar', fn: 'tally', state: posts.state },
      { kind: 'includeScalar', fn: 'headcount', state: posts.state },
    ]);
    expect(members(posts)['tally']).toBe(tally);
  });

  it('are among its members and in no listing of its properties', () => {
    const posts = collectionsOf(Collection, context)[which];

    expect(['tally' in posts, 'headcount' in posts, 'other' in posts]).toEqual([true, true, false]);
    members(posts)['tally'];
    expect(Object.keys(posts)).not.toContain('tally');
    expect(Object.keys({ ...posts })).not.toContain('tally');
  });

  it('can be replaced on one collection', () => {
    const posts = collectionsOf(Collection, context);
    const replacement = () => 'replaced';
    members(posts[which])['tally'] = replacement;

    expect(members(posts[which])['tally']).toBe(replacement);
    expect(members(posts.constructed.limit(2))['tally']).not.toBe(replacement);
    expect(Object.keys(posts[which])).not.toContain('tally');
  });

  it('leave the members of a custom class alone, at any depth', () => {
    const posts = collectionsOf(Posts as unknown as typeof Collection, context)[which];
    const published = collectionsOf(PublishedPosts as unknown as typeof Collection, context)[which];

    expect(members(posts)['headcount']?.()).toBe('a method of the class');
    expect(members(posts)['tally']?.()).toMatchObject({ fn: 'tally' });
    expect(members(published)['headcount']?.()).toBe('a method of the class');
    expect(members(published)['tally']).toBe('a field of the class');
  });

  it('do not change its class', () => {
    const posts = collectionsOf(PublishedPosts as unknown as typeof Collection, context)[which];

    expect(posts).toBeInstanceOf(PublishedPosts);
    expect(posts.constructor).toBe(PublishedPosts);
  });

  it('are those of its own client', () => {
    const other = contextWith('median');
    const here = collectionsOf(Collection, context)[which];
    const there = collectionsOf(Collection, other)[which];

    expect(['tally', 'median'].map((name) => [name in here, name in there])).toEqual([
      [true, false],
      [false, true],
    ]);
  });
});
