import { mock } from 'node:test';
import type { SqlAggregateDescriptor } from '@internal/sql-relational-core/aggregate-descriptor-registry';
import { AggregateExpr } from '@internal/sql-relational-core/ast';
import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import { buildSqlAggregateDescriptorRegistry } from '@internal/sql-relational-core/family-wiring';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
  it('reduce it, also when taken off it', () => {
    const posts = collectionsOf(Collection, context)[which];
    const { tally, headcount } = members(posts);

    expect([tally?.(), headcount?.()]).toEqual([
      { kind: 'includeScalar', fn: 'tally', state: posts.state },
      { kind: 'includeScalar', fn: 'headcount', state: posts.state },
    ]);
  });

  it('are among its members and in no listing of its properties', () => {
    const posts = collectionsOf(Collection, context)[which];

    expect(['tally' in posts, 'headcount' in posts, 'other' in posts]).toEqual([true, true, false]);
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

  it('work when it is frozen, as its other methods do', () => {
    const posts = Object.freeze(collectionsOf(Collection, context)[which]);

    expect(members(posts)['tally']?.()).toMatchObject({ fn: 'tally' });
    expect(posts.limit(2)).toBeInstanceOf(Collection);
  });

  it('work through a Proxy that logs what is read and passes the receiver on', () => {
    const read: PropertyKey[] = [];
    const posts = collectionsOf(Collection, getTestContext())[which];
    const logged = new Proxy(posts, {
      get(target, key, receiver) {
        read.push(key);
        const value: unknown = Reflect.get(target, key, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });

    expect(members(logged)['count']?.()).toEqual(members(posts)['count']?.());
    expect(members(logged)['sum']?.('views')).toEqual(members(posts)['sum']?.('views'));
    expect(read).toEqual(expect.arrayContaining(['count', 'sum']));
  });

  it('survive that something reads every member of its prototypes', () => {
    const posts = collectionsOf(Collection, context);
    for (
      let object: unknown = posts[which];
      typeof object === 'object' && object !== null;
      object = Object.getPrototypeOf(object)
    ) {
      for (const name of Object.getOwnPropertyNames(object)) {
        try {
          Reflect.get(object, name);
        } catch {
          // Some getters refuse any object but a collection.
        }
      }
    }

    expect(members(posts.constructed.limit(2))['tally']?.()).toMatchObject({ fn: 'tally' });
    expect(members(posts.constructed)['tally']?.()).toMatchObject({ fn: 'tally' });
  });

  it('do not take the name of a field of the base class', () => {
    const { state } = collectionsOf(Collection, contextWith('state', 'ctx'))[which];

    expect(state).toHaveProperty('tables');
  });

  it('leave new.target in the constructor of a custom class as it is', () => {
    const seen: unknown[] = [];
    class Paged extends Collection<TestContract, 'Post'> {
      static readonly pageSize = 20;
      constructor(...args: ConstructorParameters<typeof Collection<TestContract, 'Post'>>) {
        super(...args);
        seen.push(new.target === Paged, new.target.pageSize);
      }
    }
    collectionsOf(Paged as unknown as typeof Collection, context)[which];

    expect(seen).toEqual([true, 20, true, 20]);
  });

  it('do not change its class', () => {
    const posts = collectionsOf(PublishedPosts as unknown as typeof Collection, context)[which];

    expect(posts).toBeInstanceOf(PublishedPosts);
    expect(posts.constructor).toBe(PublishedPosts);
  });

  it('are those of its own client', () => {
    const here = members(collectionsOf(Collection, context)[which]);
    const there = members(collectionsOf(Collection, contextWith('median'))[which]);

    expect([here['tally']?.(), there['median']?.()]).toMatchObject([
      { fn: 'tally' },
      { fn: 'median' },
    ]);
  });
});

/** A collection as an `include` callback gets it, and one as `db.orm` gives it, on which a reducer throws unless it is mocked. */
const places: Record<string, () => Collection<TestContract, 'Post'>> = {
  'in an include callback': () => collectionsOf(Collection, context).constructed,
  'on db.orm': () =>
    new Collection({ runtime: createMockRuntime(), context }, 'Post', { namespaceId: 'public' }),
};

// All of this worked on release 8.0, so it has to go on working: docs/oss/versioning.md, "What stays compatible".
describe.each(Object.entries(places))('a mock of a reducer %s', (place, collection) => {
  afterEach(() => {
    vi.restoreAllMocks();
    mock.restoreAll();
  });

  const outcomeOf = (reducer: Reducer | undefined) => {
    try {
      return reducer?.();
    } catch (error) {
      return error;
    }
  };
  const real =
    place === 'on db.orm'
      ? expect.objectContaining({ code: 'ORM.INCLUDE_INVALID' })
      : expect.objectContaining({ kind: 'includeScalar', fn: 'tally' });

  it.each([
    [
      'vi.spyOn',
      (posts: Members) => {
        const spy = vi.spyOn(posts, 'tally');
        return () => spy.mock.calls.length;
      },
    ],
    [
      'mock.method of node:test',
      (posts: Members) => {
        const spy = mock.method(posts, 'tally');
        return () => spy.mock.callCount();
      },
    ],
  ])('made with %s counts the calls and calls the real one', (_tool, spyOn) => {
    const posts = members(collection());
    const count = spyOn(posts);

    expect(outcomeOf(() => posts['tally']?.())).toEqual(real);
    expect(count()).toBe(1);
  });

  it.each([
    ['vi.spyOn', (posts: Members) => vi.spyOn(posts, 'tally').mockReturnValue('mocked')],
    ['mock.method of node:test', (posts: Members) => mock.method(posts, 'tally', () => 'mocked')],
  ])('made with %s and a replacement answers, and can be taken back', (_tool, replace) => {
    const posts = members(collection());
    replace(posts);
    expect(posts['tally']?.()).toBe('mocked');

    vi.restoreAllMocks();
    mock.restoreAll();

    expect(outcomeOf(() => posts['tally']?.())).toEqual(real);
  });

  it('can be made by any tool that looks for a method, such as Sinon', () => {
    let owner: object | null = collection();
    while (owner !== null && !Object.hasOwn(owner, 'tally')) owner = Object.getPrototypeOf(owner);

    expect(Object.getOwnPropertyDescriptor(owner, 'tally')).toMatchObject({
      value: expect.any(Function),
      writable: true,
      configurable: true,
    });
  });
});

describe('a change to the class of a collection', () => {
  const ofClient = (Class: typeof Collection, own: Context, includeRefinementMode = false) =>
    members(
      new Class({ runtime: createMockRuntime(), context: own }, 'Post', {
        namespaceId: 'public',
        includeRefinementMode,
      }),
    );
  /** A class of its own for each test, because each one changes it. */
  const freshClass = () =>
    class extends Collection<TestContract, 'Post'> {} as unknown as typeof Collection;
  const sameNames = () => contextWith('headcount', 'tally');

  afterEach(() => {
    vi.restoreAllMocks();
    mock.restoreAll();
  });

  it('through one collection reaches those of every client', () => {
    const Class = freshClass();
    const prototype = Object.getPrototypeOf(ofClient(Class, context)) as Members;
    vi.spyOn(prototype, 'all').mockReturnValue('mocked');

    expect(ofClient(Class, sameNames())['all']?.()).toBe('mocked');
  });

  it.each(['all', 'tally'])('mocks %s again after node:test took a mock back', (name) => {
    const Class = freshClass();
    const posts = ofClient(Class, context);
    mock.method(Object.getPrototypeOf(posts) as Members, name, () => 'first');
    expect(posts[name]?.()).toBe('first');
    mock.restoreAll();

    mock.method(members(Class.prototype), name, () => 'second');

    expect([posts, ofClient(Class, sameNames())].map((own) => own[name]?.())).toEqual([
      'second',
      'second',
    ]);
  });

  it('leaves the reducers of an include callback whole when node:test took a mock back', () => {
    const Class = freshClass();
    ofClient(Class, context);
    mock.method(members(Class.prototype), 'tally', () => 'mocked');
    mock.restoreAll();
    const { tally } = ofClient(Class, context, true);

    expect(tally?.()).toMatchObject({ fn: 'tally' });
  });

  it.each([
    ['on db.orm', false],
    ['in an include callback', true],
  ])('adds a method with the name of a reducer at any time, %s', (_place, inCallback) => {
    const Class = freshClass();
    ofClient(Class, context, inCallback);
    members(Class.prototype)['tally'] = () => 'added late';

    expect(
      [context, sameNames()].map((own) => ofClient(Class, own, inCallback)['tally']?.()),
    ).toEqual(['added late', 'added late']);
  });
});

it('a reducer keeps its name when the base class has a method of that name', () => {
  const base = Object.getPrototypeOf(Posts.prototype) as Members;
  base['later'] = () => 'a method that a later release added';
  try {
    const own = contextWith('later');
    const reads = [own, context].map((of) => members(collectionsOf(Collection, of).derived));

    expect(reads.map((posts) => posts['later']?.())).toEqual([
      expect.objectContaining({ fn: 'later' }),
      'a method that a later release added',
    ]);
  } finally {
    delete base['later'];
  }
});
