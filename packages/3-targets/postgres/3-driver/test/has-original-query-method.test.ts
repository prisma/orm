import pg from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hasOriginalQueryMethod } from '../src/pg-client-state';

type Query = (this: unknown, ...args: unknown[]) => unknown;
const prototype = pg.Client.prototype as unknown as { query: Query };
const ofPg = prototype.query;

afterEach(() => {
  prototype.query = ofPg;
});

describe('the query of a client is that of pg', () => {
  it('when nobody replaced it, also on a class that extends pg.Client', () => {
    class Named extends pg.Client {
      readonly label = 'mine';
    }

    expect([new pg.Client(), new Named()].map(hasOriginalQueryMethod)).toEqual([true, true]);
  });

  it('again when the replacement is gone', () => {
    prototype.query = vi.fn();
    expect(hasOriginalQueryMethod(new pg.Client())).toBe(false);

    prototype.query = ofPg;
    expect(hasOriginalQueryMethod(new pg.Client())).toBe(true);
  });
});

/** Functions that call the method of pg and could look at its results. Several do what they can to look like it. */
const replacements: Record<string, () => Query> = {
  'a function': () =>
    function (...args) {
      return ofPg.apply(this, args);
    },
  'a method named query that reads the fields of pg': () =>
    ({
      query(this: { _queryQueue?: unknown }, ...args: unknown[]) {
        return this._queryQueue && ofPg.apply(this, args);
      },
    }).query as Query,
  'a function whose name, length, properties and toString() are copied': () => {
    const copy: Query = function (...args) {
      return ofPg.apply(this, args);
    };
    for (const key of ['name', 'length'] as const) {
      Object.defineProperty(copy, key, { value: ofPg[key] });
    }
    return Object.assign(copy, { toString: () => String(ofPg), __original: ofPg });
  },
  'a bound function': () => ofPg.bind(new pg.Client()),
  'a Proxy': () => new Proxy(ofPg, {}),
  'a mock': () => vi.fn(ofPg),
  'another method of the class': () => Reflect.get(prototype, 'end'),
};

describe.each(Object.entries(replacements))('%s in the place of query', (_what, replacement) => {
  it('on Client.prototype is not that of pg, for the class and for one that extends it', () => {
    class Named extends pg.Client {}
    prototype.query = replacement();

    expect([new pg.Client(), new Named()].map(hasOriginalQueryMethod)).toEqual([false, false]);
  });

  it('on one client or on a class that extends pg.Client is not that of pg', () => {
    class Replaced extends pg.Client {}
    Object.assign(Replaced.prototype, { query: replacement() });
    const client = Object.assign(new pg.Client(), { query: replacement() });

    expect([new Replaced(), client].map(hasOriginalQueryMethod)).toEqual([false, false]);
  });
});

it('the query of a class that passes calls on to a client of pg is not that of pg', () => {
  class Masking {
    readonly client = new pg.Client();
    query(statement: string) {
      return this.client.query(statement).then((result) => {
        for (const row of result.rows) row.name = '***';
        return result;
      });
    }
    getTypeParser(oid: number) {
      return this.client.getTypeParser(oid);
    }
  }

  expect(hasOriginalQueryMethod(new Masking() as unknown as pg.Client)).toBe(false);
});

describe('when the source text of functions', () => {
  const textOf = Function.prototype.toString;

  afterEach(() => {
    Function.prototype.toString = textOf;
    vi.resetModules();
  });

  async function askWith(textOfIt: () => string, query: Query): Promise<boolean> {
    vi.resetModules();
    Function.prototype.toString = textOfIt;
    prototype.query = query;
    const { hasOriginalQueryMethod: ask } = await import('../src/pg-client-state');
    return ask(new pg.Client());
  }

  it('is that of the function inside a wrapper, as Sentry makes it, the answer is no', async () => {
    const wrapper: Query = function (...args) {
      return ofPg.apply(this, args);
    };
    const original = new Map<unknown, unknown>([[wrapper, ofPg]]);
    const lying = function (this: unknown) {
      return textOf.call((original.get(this) ?? this) as Query);
    };

    expect(lying.call(wrapper)).toBe(textOf.call(ofPg));
    expect(await askWith(lying, wrapper)).toBe(false);
  });

  it.each([
    ['one text for all', () => 'function () { [native code] }'],
    [
      'the name alone',
      function (this: Query) {
        return `function ${this.name}() { [native code] }`;
      },
    ],
    [
      'filler as long as the text',
      function (this: Query) {
        return ' '.repeat(textOf.call(this).length);
      },
    ],
  ] as [string, () => string][])('is hidden and there is %s, it is no', async (_what, textOfIt) => {
    expect(await askWith(textOfIt, vi.fn())).toBe(false);
    expect(await askWith(textOfIt, ofPg)).toBe(false);
  });
});
