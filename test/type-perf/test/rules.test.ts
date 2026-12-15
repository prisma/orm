import { describe, expect, it } from 'vitest';
import {
  type BudgetsFile,
  budgetFor,
  caseCosts,
  countChanges,
  countsFile,
  lowerAnchors,
  type Measurement,
  overBudget,
  scalingFailures,
} from '../src/rules';

const versions = { '5.9': '5.9.3', '7.0': '7.0.2' } as const;

function measurement(
  caseName: string,
  models: number,
  instantiations: number,
  compiler: '5.9' | '7.0' = '5.9',
): Measurement {
  return { caseName, models, compiler, instantiations, types: instantiations / 10 };
}

const policy = { margin: 0.15, minimumHeadroom: 1000, maxGrowthWithSchema: 1.5 };

function budgets(
  anchors: BudgetsFile['anchors'],
  growsWithSchema: readonly string[] = [],
): BudgetsFile {
  return { ...policy, growsWithSchema: [...growsWithSchema], anchors };
}

describe('caseCosts', () => {
  it('charges each case the instantiations above the client program of the same size and compiler', () => {
    const costs = caseCosts([
      measurement('client', 10, 14_000),
      measurement('client', 500, 19_000),
      measurement('client', 10, 24_000, '7.0'),
      measurement('orm/userById', 10, 20_000),
      measurement('orm/userById', 500, 26_000),
      measurement('orm/userById', 10, 31_000, '7.0'),
    ]);
    expect(costs).toEqual([
      { caseName: 'client', models: 10, compiler: '5.9', cost: 14_000 },
      { caseName: 'client', models: 500, compiler: '5.9', cost: 19_000 },
      { caseName: 'client', models: 10, compiler: '7.0', cost: 24_000 },
      { caseName: 'orm/userById', models: 10, compiler: '5.9', cost: 6_000 },
      { caseName: 'orm/userById', models: 500, compiler: '5.9', cost: 7_000 },
      { caseName: 'orm/userById', models: 10, compiler: '7.0', cost: 7_000 },
    ]);
  });

  it('refuses measurements without the client program to subtract', () => {
    expect(() => caseCosts([measurement('orm/userById', 10, 20_000)])).toThrow(
      'no client measurement for 10 models on TypeScript 5.9',
    );
  });
});

describe('countsFile', () => {
  it('groups exact counts by case, schema size and compiler, sorted by case', () => {
    expect(
      countsFile(
        [
          measurement('orm/userById', 10, 20_000),
          measurement('client', 10, 14_000),
          measurement('client', 10, 24_000, '7.0'),
        ],
        versions,
      ),
    ).toEqual({
      compilers: versions,
      cases: {
        client: {
          '10': {
            '5.9': { instantiations: 14_000, types: 1_400 },
            '7.0': { instantiations: 24_000, types: 2_400 },
          },
        },
        'orm/userById': { '10': { '5.9': { instantiations: 20_000, types: 2_000 } } },
      },
    });
    expect(
      Object.keys(countsFile([measurement('b', 10, 1), measurement('a', 10, 1)], versions).cases),
    ).toEqual(['a', 'b']);
  });
});

describe('countChanges', () => {
  const recorded = countsFile(
    [measurement('client', 10, 14_000), measurement('orm/userById', 10, 20_000)],
    versions,
  );

  it('finds nothing when the measured counts equal the recorded ones', () => {
    expect(countChanges(recorded, recorded)).toEqual([]);
  });

  it('lists every count that went up, went down, appeared or disappeared', () => {
    const measured = countsFile(
      [measurement('client', 10, 13_000), measurement('orm/first', 10, 18_000)],
      versions,
    );
    expect(countChanges(recorded, measured)).toEqual([
      {
        caseName: 'client',
        models: 10,
        compiler: '5.9',
        metric: 'instantiations',
        before: 14_000,
        after: 13_000,
      },
      {
        caseName: 'client',
        models: 10,
        compiler: '5.9',
        metric: 'types',
        before: 1_400,
        after: 1_300,
      },
      {
        caseName: 'orm/first',
        models: 10,
        compiler: '5.9',
        metric: 'instantiations',
        before: undefined,
        after: 18_000,
      },
      {
        caseName: 'orm/first',
        models: 10,
        compiler: '5.9',
        metric: 'types',
        before: undefined,
        after: 1_800,
      },
      {
        caseName: 'orm/userById',
        models: 10,
        compiler: '5.9',
        metric: 'instantiations',
        before: 20_000,
        after: undefined,
      },
      {
        caseName: 'orm/userById',
        models: 10,
        compiler: '5.9',
        metric: 'types',
        before: 2_000,
        after: undefined,
      },
    ]);
  });

  it('reports a compiler version change, because it changes every count', () => {
    expect(
      countChanges(recorded, { ...recorded, compilers: { '5.9': '5.9.4', '7.0': '7.0.2' } }),
    ).toEqual([
      {
        caseName: 'TypeScript 5.9',
        models: 0,
        compiler: '5.9',
        metric: 'version',
        before: '5.9.3',
        after: '5.9.4',
      },
    ]);
  });
});

describe('budgetFor', () => {
  it('allows the margin over the anchor', () => {
    expect(budgetFor(100_000, policy)).toBe(115_000);
  });

  it('allows at least the minimum headroom over a small anchor', () => {
    expect(budgetFor(2_000, policy)).toBe(3_000);
  });
});

describe('overBudget', () => {
  it('reports each cost above its budget with the anchor and the budget', () => {
    const costs = [
      { caseName: 'orm/userById', models: 500, compiler: '5.9' as const, cost: 115_001 },
      { caseName: 'orm/userById', models: 10, compiler: '5.9' as const, cost: 115_000 },
    ];
    expect(
      overBudget(
        costs,
        budgets({ 'orm/userById': { '10': { '5.9': 100_000 }, '500': { '5.9': 100_000 } } }),
      ),
    ).toEqual([
      {
        caseName: 'orm/userById',
        models: 500,
        compiler: '5.9',
        cost: 115_001,
        anchor: 100_000,
        budget: 115_000,
      },
    ]);
  });

  it('treats a case without an anchor as new, not as over budget', () => {
    expect(
      overBudget([{ caseName: 'orm/first', models: 10, compiler: '5.9', cost: 9 }], budgets({})),
    ).toEqual([]);
  });
});

describe('scalingFailures', () => {
  it('requires a case to cost the same on every schema size', () => {
    const costs = [
      { caseName: 'orm/all', models: 10, compiler: '5.9' as const, cost: 9_000 },
      { caseName: 'orm/all', models: 500, compiler: '5.9' as const, cost: 9_001 },
      { caseName: 'orm/first', models: 10, compiler: '5.9' as const, cost: 9_000 },
      { caseName: 'orm/first', models: 500, compiler: '5.9' as const, cost: 9_000 },
    ];
    expect(scalingFailures(costs, policy)).toEqual([
      {
        caseName: 'orm/all',
        compiler: '5.9',
        smallModels: 10,
        largeModels: 500,
        small: 9_000,
        large: 9_001,
        limit: 9_000,
        allowedToGrow: false,
      },
    ]);
  });

  it('lets a case listed in growsWithSchema grow by maxGrowthWithSchema and no more', () => {
    const costs = [
      { caseName: 'orm/create', models: 10, compiler: '5.9' as const, cost: 9_000 },
      { caseName: 'orm/create', models: 500, compiler: '5.9' as const, cost: 13_500 },
      { caseName: 'orm/create', models: 10, compiler: '7.0' as const, cost: 9_000 },
      { caseName: 'orm/create', models: 500, compiler: '7.0' as const, cost: 13_501 },
    ];
    expect(scalingFailures(costs, { ...policy, growsWithSchema: ['orm/create'] })).toEqual([
      {
        caseName: 'orm/create',
        compiler: '7.0',
        smallModels: 10,
        largeModels: 500,
        small: 9_000,
        large: 13_501,
        limit: 13_500,
        allowedToGrow: true,
      },
    ]);
  });

  it('lets a small listed case grow by the minimum headroom', () => {
    const costs = [
      { caseName: 'orm/create', models: 10, compiler: '7.0' as const, cost: 500 },
      { caseName: 'orm/create', models: 500, compiler: '7.0' as const, cost: 1_500 },
    ];
    expect(scalingFailures(costs, { ...policy, growsWithSchema: ['orm/create'] })).toEqual([]);
  });

  it('leaves the client program out, because it carries the work done once per contract', () => {
    const costs = [
      { caseName: 'client', models: 10, compiler: '5.9' as const, cost: 27_000 },
      { caseName: 'client', models: 500, compiler: '5.9' as const, cost: 87_000 },
    ];
    expect(scalingFailures(costs, policy)).toEqual([]);
  });
});

describe('lowerAnchors', () => {
  it('lowers an anchor to a lower cost and keeps it when the cost is higher', () => {
    const result = lowerAnchors(budgets({ 'orm/a': { '10': { '5.9': 100, '7.0': 100 } } }), [
      { caseName: 'orm/a', models: 10, compiler: '5.9', cost: 80 },
      { caseName: 'orm/a', models: 10, compiler: '7.0', cost: 120 },
    ]);
    expect(result).toEqual(budgets({ 'orm/a': { '10': { '5.9': 80, '7.0': 100 } } }));
  });

  it('anchors a new case at its cost and drops the anchors of a removed case', () => {
    const result = lowerAnchors(budgets({ 'orm/removed': { '10': { '5.9': 100 } } }), [
      { caseName: 'orm/new', models: 10, compiler: '5.9', cost: 70 },
    ]);
    expect(result).toEqual(budgets({ 'orm/new': { '10': { '5.9': 70 } } }));
  });

  it('keeps the policy numbers as they are', () => {
    const custom = {
      margin: 0.3,
      minimumHeadroom: 5,
      maxGrowthWithSchema: 2,
      growsWithSchema: [],
      anchors: {},
    };
    expect(lowerAnchors(custom, [])).toEqual(custom);
  });

  it('starts growsWithSchema from the cases that grow, when the file has no list yet', () => {
    const result = lowerAnchors({ ...policy, anchors: {} }, [
      { caseName: 'orm/create', models: 10, compiler: '5.9', cost: 100 },
      { caseName: 'orm/create', models: 500, compiler: '5.9', cost: 150 },
      { caseName: 'orm/read', models: 10, compiler: '5.9', cost: 100 },
      { caseName: 'orm/read', models: 500, compiler: '5.9', cost: 100 },
    ]);
    expect(result.growsWithSchema).toEqual(['orm/create']);
  });

  it('removes a case from growsWithSchema once it costs the same on every size, and never adds one', () => {
    const result = lowerAnchors(budgets({}, ['orm/fixed', 'orm/create', 'orm/removed']), [
      { caseName: 'orm/fixed', models: 10, compiler: '5.9', cost: 100 },
      { caseName: 'orm/fixed', models: 500, compiler: '5.9', cost: 100 },
      { caseName: 'orm/create', models: 10, compiler: '7.0', cost: 100 },
      { caseName: 'orm/create', models: 500, compiler: '7.0', cost: 150 },
      { caseName: 'orm/new', models: 10, compiler: '5.9', cost: 100 },
      { caseName: 'orm/new', models: 500, compiler: '5.9', cost: 150 },
    ]);
    expect(result.growsWithSchema).toEqual(['orm/create']);
  });
});
