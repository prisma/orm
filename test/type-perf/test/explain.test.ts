import { describe, expect, it } from 'vitest';
import { hotSpots, traceTree } from '../src/explain';

const types = [
  {
    id: 1,
    symbolName: 'Collection',
    firstDeclaration: {
      path: '/repo/packages/sql-orm-client/src/collection.ts',
      start: { line: 120 },
    },
  },
  { id: 2, symbolName: 'CollectionBase' },
  { id: 3, aliasSymbolName: 'CreateInput', display: '{ title: string; }' },
];

const events = [
  {
    ph: 'X',
    name: 'checkSourceFile',
    ts: 0,
    dur: 900_000,
    args: { path: '/repo/test/type-perf/cases/client.ts' },
  },
  {
    ph: 'X',
    name: 'checkSourceFile',
    ts: 1_000_000,
    dur: 500_000,
    args: { path: '/repo/test/type-perf/cases/orm/createTask.ts' },
  },
  { ph: 'X', name: 'checkExpression', ts: 1_000_000, dur: 400_000, args: { kind: 213, pos: 90 } },
  {
    ph: 'X',
    name: 'structuredTypeRelatedTo',
    ts: 1_010_000,
    dur: 300_000,
    args: { sourceId: 1, targetId: 2 },
  },
  { ph: 'X', name: 'getVariancesWorker', ts: 1_020_000, dur: 250_000, args: { id: 2 } },
  {
    ph: 'X',
    name: 'structuredTypeRelatedTo',
    ts: 1_320_000,
    dur: 2_000,
    args: { sourceId: 3, targetId: 3 },
  },
  {
    ph: 'X',
    name: 'structuredTypeRelatedTo',
    ts: 1_330_000,
    dur: 60_000,
    args: { sourceId: 3, targetId: 2 },
  },
];

describe('traceTree', () => {
  it('prints the events under the case file that took at least the threshold, nested by time', () => {
    expect(
      traceTree(events, types, 'cases/orm/createTask.ts', { minMs: 50, maxDepth: 10 }),
    ).toEqual([
      '500ms checkSourceFile cases/orm/createTask.ts',
      '  400ms checkExpression kind=213 pos=90',
      '    300ms structuredTypeRelatedTo source=Collection @src/collection.ts:120 target=CollectionBase',
      '      250ms getVariancesWorker type=CollectionBase',
      '    60ms structuredTypeRelatedTo source=CreateInput "{ title: string; }" target=CollectionBase',
    ]);
  });

  it('fails when the trace has no check of the case file', () => {
    expect(() =>
      traceTree(events, types, 'cases/orm/missing.ts', { minMs: 50, maxDepth: 10 }),
    ).toThrow('the trace has no checkSourceFile event for cases/orm/missing.ts');
  });
});

describe('hotSpots', () => {
  it('sums the time of relations and variance computations under the case file by the types involved', () => {
    expect(hotSpots(events, types, 'cases/orm/createTask.ts', 3)).toEqual([
      '300ms structuredTypeRelatedTo source=Collection @src/collection.ts:120 target=CollectionBase (1 time)',
      '250ms getVariancesWorker type=CollectionBase (1 time)',
      '60ms structuredTypeRelatedTo source=CreateInput "{ title: string; }" target=CollectionBase (1 time)',
    ]);
  });
});
