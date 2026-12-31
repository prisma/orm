import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { buildSync } from 'esbuild';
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

type Pg = Pick<typeof pg, 'Client'>;
type QueryClass = new (config: object) => object;

const load = createRequire(import.meta.url);

/** pg as esbuild puts it into a bundle, with its defaults. */
function bundled(name: string): Pg {
  const { outputFiles } = buildSync({
    stdin: { contents: `module.exports = require('${name}')`, resolveDir: import.meta.dirname },
    bundle: true,
    platform: 'node',
    external: ['pg-native'],
    write: false,
  });
  const loaded = { exports: {} };
  const run = new Function('require', 'module', 'exports', outputFiles[0]?.text ?? '');
  run(load, loaded, loaded.exports);
  return loaded.exports as Pg;
}

const versions: Record<string, () => Pg> = Object.fromEntries(
  ['pg-8.22.0', 'pg-8.23.0', 'pg-8.23.1'].flatMap((name) => [
    [name, () => load(name)],
    [`${name} in a bundle`, () => bundled(name)],
  ]),
);

/** The hashes that a pg has, by class and method. */
function hashesOf({ Client }: Pg): Record<string, string | undefined> {
  const { Query } = Client as unknown as { Query: QueryClass };
  const query = new Query({ text: '' });
  const owners = { client: new Client(), query, result: Reflect.get(query, '_result') };
  return Object.fromEntries(
    Object.entries(knownSourceHashes).flatMap(([owner, methods]) =>
      Object.keys(methods).map((name) => [
        `${owner}.${name}`,
        sourceHash(Reflect.get(owners[owner as keyof typeof owners], name)),
      ]),
    ),
  );
}

const listed: Record<string, readonly string[]> = Object.fromEntries(
  Object.entries(knownSourceHashes).flatMap(([owner, methods]) =>
    Object.entries(methods).map(([name, hashes]) => [`${owner}.${name}`, hashes]),
  ),
);

describe('the versions of pg that are listed', () => {
  it.each(Object.entries(versions))('%s is known', (_name, version) => {
    const loaded = version();

    expect(isKnownUnchangedPg(new loaded.Client())).toBe(true);
  });

  it('have every hash in the list', () => {
    const found = Object.values(versions).map((version) => hashesOf(version()));
    const used = Object.keys(listed).map((method) => [
      method,
      new Set(found.map((hashes) => hashes[method])),
    ]);

    expect(Object.fromEntries(used)).toEqual(
      Object.fromEntries(Object.entries(listed).map(([method, own]) => [method, new Set(own)])),
    );
  });
});

describe('the pg that is installed', () => {
  it('is one whose source we have read: if not, see known-pg-code.ts', () => {
    const unknown = Object.entries(hashesOf(pg)).filter(
      ([method, hash]) => !listed[method]?.includes(hash ?? ''),
    );

    expect(unknown).toEqual([]);
  });

  it('has no method on Query and Result that the list lacks', () => {
    const { Query } = pg as unknown as { Query: QueryClass };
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

it.each([
  ['has no prototype', Object.create(null)],
  ['has no constructor', new Proxy({ query() {} }, { get: () => undefined })],
])('a stand-in that %s is not pg, and asking it throws nothing', (_what, standIn) => {
  expect(isKnownUnchangedPg(standIn)).toBe(false);
});

describe('emit(), to which pg gives each row', () => {
  const { Query } = pg as unknown as { Query: { prototype: EventEmitter } };
  const ofNode = EventEmitter.prototype.emit;
  const masking = function (this: EventEmitter, name: string, ...args: unknown[]) {
    return ofNode.call(this, name, ...args);
  };

  afterEach(() => {
    Reflect.deleteProperty(Query.prototype, 'emit');
    EventEmitter.prototype.emit = ofNode;
  });

  it.each([
    ['pg.Query', Query.prototype],
    ['every EventEmitter', EventEmitter.prototype],
  ])('is noticed when somebody replaced it on %s', (_owner, prototype) => {
    prototype.emit = masking;
    const known = isKnownUnchangedPg(new pg.Client());
    prototype.emit = ofNode;

    expect(known).toBe(false);
  });
});

describe('something in the place of a class inside pg', () => {
  const inPlaceOf = (file: string, wrap: (own: QueryClass) => unknown) =>
    clientClassFromSource((source) => source, { [file]: wrap });
  const wrappers: Record<string, (own: QueryClass) => unknown> = {
    'a function that shares its prototype': (own) => {
      function made(...args: [object]) {
        return Object.assign(new own(...args), { addRow() {}, handleDataRow() {} });
      }
      return Object.assign(made, { prototype: own.prototype });
    },
    'a class that refuses an empty text': (own) =>
      class Strict extends own {
        constructor(config: { text?: string }) {
          if (config.text === '') throw new Error('empty');
          super(config);
        }
      },
    'a Proxy': (own) =>
      new Proxy(own, {
        construct: (target, args) =>
          Object.assign(Reflect.construct(target, args), { addRow() {}, handleDataRow() {} }),
      }),
  };

  it.each(
    ['./query', './result'].flatMap((file) =>
      Object.entries(wrappers).map(([what, wrap]) => [what, file, wrap] as const),
    ),
  )('%s in the place of %s is noticed', (_what, file, wrap) => {
    const Changed = inPlaceOf(file, wrap);

    expect(isKnownUnchangedPg(new Changed())).toBe(false);
  });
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
