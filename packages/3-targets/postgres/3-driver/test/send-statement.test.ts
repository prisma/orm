import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const src = join(import.meta.dirname, '../src');

it('is the only file of the runtime driver that sends to a pg client', () => {
  const senders = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts'))
    .filter((file) =>
      /(?:[cC]lient|[cC]onnection|conn|pool)\s*\.query\s*(?:\(|,|\.call|\.apply)/.test(
        readFileSync(join(src, file), 'utf8'),
      ),
    );

  // The control driver has a client of its own, which runs no transaction with a held BEGIN.
  expect(senders.sort()).toEqual([
    'exports/control.ts',
    'query-after-begin.ts',
    'send-statement.ts',
  ]);
});
