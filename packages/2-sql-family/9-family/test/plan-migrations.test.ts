import { describe, expect, it } from 'vitest';
import { planMigrationsOf } from '../src/core/migrations/plan-migrations';

const edge = (dirName: string, operationCount: number) => ({
  dirName,
  migrationHash: dirName,
  from: 'x',
  to: 'y',
  operationCount,
});

describe('planMigrationsOf', () => {
  it('gives each migration its own operations of the plan, also one without any', () => {
    const edges = [edge('001', 2), edge('002', 0), edge('003', 1)];

    expect(planMigrationsOf(3, edges)).toEqual([
      { edge: edges[0], start: 0, end: 2 },
      { edge: edges[1], start: 2, end: 2 },
      { edge: edges[2], start: 2, end: 3 },
    ]);
  });

  it.each([
    ['a plan without migrations', 0, []],
    ['a plan whose migrations do not cover its operations', 3, [edge('001', 2)]],
  ])('keeps %s together', (_name, operationCount, edges) => {
    expect(planMigrationsOf(operationCount, edges)).toEqual([
      { edge: undefined, start: 0, end: operationCount },
    ]);
  });
});
