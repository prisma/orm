import { describe, expect, it } from 'vitest';
import { viewInError } from '../../src/core/migrations/unreadable-views';

describe('the view an error of SQLite names', () => {
  it.each([
    ['error in view a: no such table: main.t', 'a', 'no such table: main.t'],
    ['error in view a: b: no such table: main.t', 'a: b', 'no such table: main.t'],
    ['error in view a after rename: ambiguous column name: c', 'a', 'ambiguous column name: c'],
    ['error in view a: b after drop column: no such column: c', 'a: b', 'no such column: c'],
  ])('is found in "%s"', (message, name, reason) => {
    expect(viewInError(message, ['a', 'a: b', 'other'])).toEqual({ name, reason });
  });

  it('is none in an error about something else', () => {
    expect(viewInError('no such table: a', ['a'])).toBeUndefined();
  });
});
