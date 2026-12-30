import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const src = join(import.meta.dirname, '../src');

const COMMENTS = /\/\*[\s\S]*?\*\/|(?<!:)\/\/.*/g;
// Matches every place that calls, passes on or binds a `.query`, on an object of any name except `this`, which is one of our own classes.
const SENDS = /(?<!\bthis)\??\.\s*query\s*(?:\?\.)?\s*(?:\(|,|\.(?:call|apply|bind)\b)/;

it('is the only file of the runtime driver that sends to a pg client', () => {
  const senders = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts'))
    .filter((file) => SENDS.test(readFileSync(join(src, file), 'utf8').replace(COMMENTS, '')));

  // The control driver has a client of its own, which runs no transaction with a held BEGIN. The runtime entry binds query() of our own connection.
  expect(senders.sort()).toEqual([
    'begin-and-statement-query.ts',
    'exports/control.ts',
    'exports/runtime.ts',
    'send-statement.ts',
  ]);
});
