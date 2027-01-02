import { describe, expect, it } from 'vitest';
import { plannedMigrationsOf } from '../src/core/migrations/planned-migrations';

const edge = (dirName: string, operationCount: number) => ({
  dirName,
  migrationHash: dirName,
  from: 'x',
  to: 'y',
  operationCount,
});

describe('plannedMigrationsOf', () => {
  it('gives each migration its own operations of the plan, also one without any', () => {
    const edges = [edge('001', 2), edge('002', 0), edge('003', 1)];

    expect(plannedMigrationsOf(3, edges)).toEqual([
      { edge: edges[0], start: 0, end: 2, last: false },
      { edge: edges[1], start: 2, end: 2, last: false },
      { edge: edges[2], start: 2, end: 3, last: true },
    ]);
  });

  it('gives one entry without operations for a plan without migrations', () => {
    expect(plannedMigrationsOf(0, [])).toEqual([{ edge: undefined, start: 0, end: 0, last: true }]);
  });

  it.each([
    ['some of its operations', [edge('001', 2)]],
    ['any', []],
  ])('refuses a plan whose migrations do not cover %s', (_name, edges) => {
    expect(() => plannedMigrationsOf(3, edges)).toThrow(
      /plan\.operations length \(3\) does not match sum of migrationEdges operationCount/,
    );
  });
});
