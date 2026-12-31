import { inspect } from 'node:util';
import type { QueryResult } from 'pg';
import { describe, expect, it } from 'vitest';
import { takeRows } from '../src/pg-result-rows';

const resultOfPg = () =>
  ({ rowCount: 1, rows: [{ id: '7' }], addRow() {} }) as unknown as QueryResult;

describe('takeRows()', () => {
  it('gives the rows, and leaves in their place something that shows what became of them', () => {
    const result = resultOfPg();

    expect(takeRows(result, true)).toEqual([{ id: '7' }]);
    expect(inspect(result)).toContain("rows: [ 'taken by Prisma, see DRIVER.RESULT_ROWS_TAKEN' ]");
  });

  it('leaves the rows in a result that somebody else could see', () => {
    const result = resultOfPg();

    expect(takeRows(result, false)).toBe(result.rows);
  });

  it('refuses every later read and change, so that nobody takes the rows for none', () => {
    const result = resultOfPg();
    takeRows(result, true);
    const { rows } = result;

    const attempts: Record<string, () => unknown> = {
      length: () => rows.length,
      index: () => rows[0],
      destructuring: () => {
        const [first] = rows;
        return first;
      },
      at: () => rows.at(0),
      map: () => rows.map((row) => row),
      forEach: () => rows.forEach(() => {}),
      concat: () => [].concat(rows as never),
      spread: () => ({ ...rows }),
      entries: () => Object.entries(rows),
      values: () => Object.values(rows),
      in: () => 0 in rows,
      hasOwn: () => Object.hasOwn(rows, 0),
      descriptor: () => Object.getOwnPropertyDescriptor(rows, 0),
      names: () => Object.getOwnPropertyNames(rows),
      from: () => Array.from(rows),
      json: () => JSON.stringify(result),
      text: () => String(rows),
      clone: () => structuredClone(rows),
      apply: () => Math.max.apply(null, rows),
      write: () => {
        rows[0] = {};
      },
      empty: () => {
        rows.length = 0;
      },
      remove: () => Reflect.deleteProperty(rows, 0),
      define: () => Object.defineProperty(rows, 0, { value: {} }),
      freeze: () => Object.freeze(rows),
      preventExtensions: () => Object.preventExtensions(rows),
      setPrototypeOf: () => Object.setPrototypeOf(rows, null),
    };
    const answered = Object.keys(attempts).filter((name) => {
      try {
        attempts[name]?.();
        return true;
      } catch {
        return false;
      }
    });

    expect(answered).toEqual([]);
    expect(attempts['length']).toThrow(
      expect.objectContaining({
        code: 'DRIVER.RESULT_ROWS_TAKEN',
        category: 'DRIVER',
        why: expect.stringContaining('inside pg'),
        nextActions: [
          { kind: 'edit-file', label: expect.stringContaining('copy the result') },
          { kind: 'edit-file', label: expect.stringContaining('Client.prototype.query') },
        ],
      }),
    );
  });
});
