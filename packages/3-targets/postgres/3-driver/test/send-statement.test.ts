import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const src = join(import.meta.dirname, '../src');

// Any `.query` that is called, passed on or bound, whatever the object is called, but for the methods of our own classes on `this`.
const COMMENTS = /\/\*[\s\S]*?\*\/|(?<!:)\/\/.*/g;
const SENDS = /(?<!\bthis)\??\.\s*query\s*(?:\?\.)?\s*(?:\(|,|\.(?:call|apply|bind)\b)/;

it('is the only file of the runtime driver that sends to a pg client', () => {
  const senders = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts'))
    .filter((file) => SENDS.test(readFileSync(join(src, file), 'utf8').replace(COMMENTS, '')));

  // The control driver has a client of its own, which runs no transaction with a held BEGIN. The runtime entry binds query() of our own connection.
  expect(senders.sort()).toEqual([
    'exports/control.ts',
    'exports/runtime.ts',
    'query-after-begin.ts',
    'rows-query.ts',
    'send-statement.ts',
  ]);
});
