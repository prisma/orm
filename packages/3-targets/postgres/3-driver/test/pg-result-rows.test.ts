import { inspect } from 'node:util';
import type { QueryResult } from 'pg';
import { describe, expect, it } from 'vitest';
import { removeRowsFromResult } from '../src/pg-result-rows';

const resultOfPg = () =>
  ({ rowCount: 1, rows: [{ id: '7' }], addRow() {} }) as unknown as QueryResult;

describe('removeRowsFromResult()', () => {
  it('leaves in the place of the rows something that shows what became of them, and the array as it is', () => {
    const result = resultOfPg();
    const { rows } = result;
    removeRowsFromResult(result);

    expect(inspect(result)).toContain("rows: [ 'taken by Prisma, see DRIVER.RESULT_ROWS_TAKEN' ]");
    expect(rows).toEqual([{ id: '7' }]);
  });

  it('refuses every later read and change, so that nobody takes the rows for none', () => {
    const result = resultOfPg();
    removeRowsFromResult(result);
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
        why: expect.stringContaining('no change to the code of pg'),
        nextActions: [
          { kind: 'edit-file', label: expect.stringContaining('copy the result') },
          { kind: 'edit-file', label: expect.stringContaining('`Client.prototype`') },
        ],
      }),
    );
  });
});
