import assert from 'node:assert/strict';
import { test } from 'node:test';
import { medianRatio, table } from './report.ts';

test('the ratio is the median of the ratios of each round, not the ratio of the medians', () => {
  assert.equal(medianRatio([10, 90, 40], [10, 30, 80]), 1);
});

test('the median of an even number of rounds is halfway between the middle two', () => {
  assert.equal(medianRatio([1, 2, 3, 4], [1, 1, 1, 1]), 2.5);
});

test('a table has a row for each request and a column for each version', () => {
  const cell = (row: string, column: string) => `${row}/${column}`;
  assert.equal(
    table('Title', ['a', 'b'], ['pg', 'tree'], cell),
    [
      'Title',
      '',
      '|   |   pg |   tree |',
      '|---|-----:|-------:|',
      '| a | a/pg | a/tree |',
      '| b | b/pg | b/tree |',
      '',
    ].join('\n'),
  );
});
