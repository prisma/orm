import pg from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';

const pristine = pg.Client.prototype.query;
const nativeToString = Function.prototype.toString;

afterEach(() => {
  Function.prototype.toString = nativeToString;
  vi.resetModules();
});

/** Loads the driver afresh, and returns whether it takes `query` for pg's own method. */
async function isTakenForOwn(query: unknown): Promise<boolean> {
  vi.resetModules();
  const { mayHavePatchedQuery } = await import('../src/pg-client-state');
  return !mayHavePatchedQuery({ query } as pg.ClientBase);
}

/** Makes a `query` method from source text, so that its `toString()` shows exactly that text. */
const method = (source: string) => new Function(`return ({ ${source} }).query`)();

describe("pg's own query() is told from a patch", () => {
  it('in the pg of this repository', async () => {
    expect(await isTakenForOwn(pristine)).toBe(true);
  });

  it.each([
    [
      'esbuild and Terser',
      'query(e,t,s){let n,i;if(e==null)throw new TypeError("Client was passed a null or undefined query");return e.submit()}',
    ],
    [
      'swc',
      'query(e,t,n){let i,s;if(null==e)throw TypeError("Client was passed a null or undefined query");return e.submit()}',
    ],
    [
      'Rolldown',
      'query(e,t,n){let r,i;if(e==null)throw TypeError(`Client was passed a null or undefined query`);return e.submit()}',
    ],
  ])('minified by %s', async (_, source) => {
    expect(await isTakenForOwn(method(source))).toBe(true);
  });

  const patches: Record<string, unknown> = {
    'a wrapper': function query(this: pg.Client, ...args: unknown[]) {
      return Reflect.apply(pristine, this, args);
    },
    'a bound function': pristine.bind(new pg.Client()),
    'a Proxy': new Proxy(pristine, {}),
    'a wrapper with a toString() of its own': Object.assign(() => undefined, {
      toString: () => nativeToString.call(pristine),
    }),
    "a wrapper written into pg's source, as Sentry does when pg is loaded": method(
      'query(__apm$arg0, __apm$arg1, __apm$arg2, ...__apm$args) { const __apm$arguments = [__apm$arg0, __apm$arg1, __apm$arg2, ...__apm$args].slice(0, arguments.length); const __apm$traced = () => { const __apm$wrapped = (config, values, callback) => { if (config == null) { throw new TypeError("Client was passed a null or undefined query"); } }; return __apm$wrapped.apply(this, __apm$arguments); }; return __apm$traced(); }',
    ),
    "a change of the arguments written into pg's source": method(
      'query(config, values, callback) { config = clean(config); if (config == null) { throw new TypeError("Client was passed a null or undefined query"); } }',
    ),
    'no function': undefined,
  };

  it.each(Object.entries(patches))('%s is a patch', async (_, query) => {
    expect(await isTakenForOwn(query)).toBe(false);
  });

  it('nothing is taken for own when a tool replaced Function.prototype.toString, as Sentry does to show the original of a wrapper', async () => {
    Function.prototype.toString = function (this: { original?: () => unknown }) {
      return nativeToString.call(this.original ?? this);
    };
    const wrapper = Object.assign(() => undefined, { original: pristine });

    expect(String(wrapper)).toContain('Client was passed a null');
    expect(await isTakenForOwn(wrapper)).toBe(false);
    expect(await isTakenForOwn(pristine)).toBe(false);
  });
});
