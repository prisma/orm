import { expect, test } from 'vitest';
import type { IndexColumn } from '../src/naming';

test('a column with a direction is representable', () => {
  const column: IndexColumn = { name: 'a', direction: 'desc' };
  expect(column).toEqual({ name: 'a', direction: 'desc' });
});

test('a column with a nulls placement is representable', () => {
  const column: IndexColumn = { name: 'a', nulls: 'first' };
  expect(column).toEqual({ name: 'a', nulls: 'first' });
});

test('a column with both is representable', () => {
  const column: IndexColumn = { name: 'a', direction: 'asc', nulls: 'first' };
  expect(column).toEqual({ name: 'a', direction: 'asc', nulls: 'first' });
});

test('a column with an operator class is representable, alone and with an ordering', () => {
  const alone: IndexColumn = { name: 'a', opclass: 'x_ops' };
  const ordered: IndexColumn = { name: 'a', direction: 'desc', opclass: 'x_ops' };
  expect([alone, ordered]).toEqual([
    { name: 'a', opclass: 'x_ops' },
    { name: 'a', direction: 'desc', opclass: 'x_ops' },
  ]);
});

test('a column object with only a name is unrepresentable', () => {
  // @ts-expect-error — a column without an option is a bare string
  const column: IndexColumn = { name: 'a' };
  expect(column).toEqual({ name: 'a' });
});
