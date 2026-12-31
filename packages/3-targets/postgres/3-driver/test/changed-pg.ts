import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type pg from 'pg';

type Wrap = (own: never) => unknown;

/**
 * The client class of pg, made from its source after `change`, as by a tool that rewrites a module while Node loads it, or by an application with `pnpm patch`.
 *
 * `wrap` has a function for each file of pg whose class gets something in its place.
 */
export function clientClassFromSource(
  change: (source: string) => string,
  wrap: Readonly<Record<string, Wrap>> = {},
): typeof pg.Client {
  const pgRequire = createRequire(import.meta.url);
  const load = (file: string, own: (source: string) => string): unknown => {
    const require = createRequire(file);
    const loaded = { exports: {} };
    const run = new Function('require', 'module', 'exports', own(readFileSync(file, 'utf8')));
    run(
      (name: string) => {
        const exports =
          name === './query' && './result' in wrap
            ? load(require.resolve(name), (source) => source)
            : require(name);
        return wrap[name]?.(exports as never) ?? exports;
      },
      loaded,
      loaded.exports,
    );
    return loaded.exports;
  };
  return load(pgRequire.resolve('pg/lib/client.js'), change) as typeof pg.Client;
}

/** Replaces the body of pg's `query` method with `statement`, which can run the old body by calling `original()`. */
export function replaceQueryBody(statement: string): (source: string) => string {
  return (source) => {
    const from = source.indexOf('\n  query(config, values, callback) {\n');
    const to = source.indexOf('\n  }\n', from + 1);
    if (from < 0 || to < 0) throw new Error('pg has another method query() than expected');
    const body = source.slice(source.indexOf('{', from) + 1, to);
    return `${source.slice(0, from)}
  query(config, values, callback) {
    const original = () => {${body}
    }
    ${statement}
  }
${source.slice(to + 5)}`;
  };
}
