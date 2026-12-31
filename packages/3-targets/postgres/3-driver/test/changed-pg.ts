import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type pg from 'pg';

/** The client of pg, made from its source after `change`, as by a tool that rewrites a module while Node loads it, or by an application with `pnpm patch`. */
export function clientFromSource(change: (source: string) => string): typeof pg.Client {
  const file = createRequire(import.meta.url).resolve('pg/lib/client.js');
  const loaded = { exports: {} };
  const load = new Function('require', 'module', 'exports', change(readFileSync(file, 'utf8')));
  load(createRequire(file), loaded, loaded.exports);
  return loaded.exports as typeof pg.Client;
}

/** Puts `statement` into the method `query` of pg, which can call what stood there before as `original()`. */
export function withQueryInside(statement: string): (source: string) => string {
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
