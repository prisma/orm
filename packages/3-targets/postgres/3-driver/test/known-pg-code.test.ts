import pg from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isKnownUnchangedPg, knownSourceHashes, sourceHash } from '../src/known-pg-code';
import { clientClassFromSource, replaceQueryBody } from './changed-pg';

type Query = (this: unknown, ...args: unknown[]) => unknown;
const prototype = pg.Client.prototype as unknown as { query: Query };
const ofPg = prototype.query;

afterEach(() => {
  prototype.query = ofPg;
});

describe('the pg that is installed', () => {
  it('is one whose source we have read: if not, see known-pg-code.ts', () => {
    const { Query } = pg as unknown as { Query: new (config: object) => object };
    const owners = {
      client: pg.Client.prototype,
      query: Query.prototype,
      result: Object.getPrototypeOf(Reflect.get(new Query({ text: '' }), '_result')),
    };
    const unknownMethods = Object.entries(knownSourceHashes).flatMap(([owner, methods]) =>
      Object.entries(methods).flatMap(([name, hashes]) => {
        const hash = sourceHash(Reflect.get(owners[owner as keyof typeof owners], name)) ?? '';
        return (hashes as readonly string[]).includes(hash) ? [] : [`${owner}.${name}: ${hash}`];
      }),
    );

    expect(unknownMethods).toEqual([]);
  });

  it('has no method on Query and Result that the list lacks', () => {
    const { Query } = pg as unknown as { Query: new (config: object) => object };
    const result: object = Reflect.get(new Query({ text: '' }), '_result');

    expect(Object.getOwnPropertyNames(Query.prototype).sort()).toEqual(
      Object.keys(knownSourceHashes.query).sort(),
    );
    expect(Object.getOwnPropertyNames(Object.getPrototypeOf(result)).sort()).toEqual(
      Object.keys(knownSourceHashes.result).sort(),
    );
  });

  it('answers alone when nobody wrapped it, also for a class that extends pg.Client', () => {
    class Named extends pg.Client {
      readonly label = 'mine';
    }

    expect([new pg.Client(), new Named()].map(isKnownUnchangedPg)).toEqual([true, true]);
  });

  it('answers alone again when a wrapper is gone', () => {
    prototype.query = vi.fn();
    expect(isKnownUnchangedPg(new pg.Client())).toBe(false);

    prototype.query = ofPg;
    expect(isKnownUnchangedPg(new pg.Client())).toBe(true);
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

    expect([new pg.Client(), new Named()].map(isKnownUnchangedPg)).toEqual([false, false]);
  });

  it('on one client or on a class that extends pg.Client is not that of pg', () => {
    class Replaced extends pg.Client {}
    Object.assign(Replaced.prototype, { query: replacement() });
    const client = Object.assign(new pg.Client(), { query: replacement() });

    expect([new Replaced(), client].map(isKnownUnchangedPg)).toEqual([false, false]);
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

  expect(isKnownUnchangedPg(new Masking() as unknown as pg.Client)).toBe(false);
});

describe('a method inside pg that somebody replaced', () => {
  const { Query } = pg as unknown as { Query: new (config: object) => object };
  const result = Object.getPrototypeOf(Reflect.get(new Query({ text: '' }), '_result'));
  const methods = Object.entries({
    client: pg.Client.prototype,
    query: Query.prototype,
    result,
  }).flatMap(([owner, object]) =>
    Object.keys(knownSourceHashes[owner as keyof typeof knownSourceHashes]).map(
      (name) => [`${owner}.${name}`, object as Record<string, Query>, name] as const,
    ),
  );

  it.each(methods)('%s', (_what, owner, name) => {
    const own = owner[name] as Query;
    owner[name] = function (...args) {
      return own.apply(this, args);
    };
    const answersAlone = isKnownUnchangedPg(new pg.Client());
    owner[name] = own;

    expect(answersAlone).toBe(false);
    expect(isKnownUnchangedPg(new pg.Client())).toBe(true);
  });

  it('on one client, or with a promise class of its own', () => {
    class Masking<T> extends Promise<T> {}

    expect(
      [
        Object.assign(new pg.Client(), { _handleDataRow() {} }),
        new pg.Client({ Promise: Masking } as pg.ClientConfig),
      ].map(isKnownUnchangedPg),
    ).toEqual([false, false]);
  });
});

describe('a pg whose source was changed', () => {
  it('is known when only its format changed, as in a bundle', () => {
    const bundled = clientClassFromSource((source) =>
      source
        .replace(/^ +\/\/.*$/gm, '')
        .replaceAll("'", '"')
        .replace(/\bconst\b/g, 'var')
        .replace(/\bQuery\b(?!Queue)/g, 'Query2')
        .replaceAll('Client.Query2', 'Client.Query'),
    );

    expect(isKnownUnchangedPg(new bundled())).toBe(true);
  });

  it.each([
    [
      'by a tool that publishes each result',
      replaceQueryBody(
        "return require('node:diagnostics_channel').tracingChannel('x').tracePromise(original)",
      ),
    ],
    [
      'by an application, to mask a value',
      replaceQueryBody(
        'return original().then((r) => { for (const x of r.rows) x.name = 0; return r })',
      ),
    ],
  ])('is not known when it was changed %s', (_how, change) => {
    const Changed = clientClassFromSource(change);

    expect(isKnownUnchangedPg(new Changed())).toBe(false);
  });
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
    const { isKnownUnchangedPg: ask } = await import('../src/known-pg-code');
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

  it('is that of the function inside a wrapper, and a Proxy hides it, the answer is no', async () => {
    const wrapper: Query = function (...args) {
      return ofPg.apply(this, args);
    };
    const lying = new Proxy(textOf, {
      apply: (target, value) => Reflect.apply(target, value === wrapper ? ofPg : value, []),
    });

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
