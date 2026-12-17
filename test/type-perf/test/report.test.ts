import { describe, expect, it } from 'vitest';
import { report } from '../src/report';

const policy = { margin: 0.15, minimumHeadroom: 1000 };

const clean = {
  costs: [{ caseName: 'orm/userById', models: 10, compiler: '5.9' as const, cost: 4_789 }],
  budgets: { ...policy, anchors: { 'orm/userById': { '10': { '5.9': 4_789 } } } },
  overBudget: [],
  scaling: [],
  updates: [],
};

describe('report', () => {
  it('says the check passed and lists each cost against its budget', () => {
    const text = report(clean);
    expect(text).toContain(
      'Every case is within its budget and costs the same on every schema size, and `budgets.json` is up to date.',
    );
    expect(text).toContain('| orm/userById | 10 | 5.9 | 4,789 | 5,789 |');
  });

  it('names the case over budget and tells the agent what to do before asking for a higher budget', () => {
    const text = report({
      ...clean,
      overBudget: [
        {
          caseName: 'orm/userById',
          models: 500,
          compiler: '5.9',
          cost: 9_000,
          anchor: 4_789,
          budget: 5_789,
        },
      ],
    });
    expect(text).toContain('| orm/userById | 500 | 5.9 | 9,000 | 4,789 | 5,789 |');
    expect(text).toContain('pnpm type-perf:explain orm/userById --models 500');
    expect(text).toContain('git log -p -- test/type-perf/budgets.json');
    expect(text).toContain('ask the operator to raise its anchor in `test/type-perf/budgets.json`');
  });

  it('names a case whose cost grows with the schema', () => {
    const text = report({
      ...clean,
      scaling: [
        {
          caseName: 'orm/createTask',
          compiler: '5.9',
          smallModels: 10,
          largeModels: 500,
          small: 12_910,
          large: 87_636,
        },
      ],
    });
    expect(text).toContain('| orm/createTask | 5.9 | 12,910 | 87,636 |');
    expect(text).toContain('pnpm type-perf:explain orm/createTask --models 500');
  });

  it('lists what pnpm type-perf:update would change in the budget file and asks to run it', () => {
    const text = report({
      ...clean,
      updates: [
        {
          kind: 'lower',
          caseName: 'orm/userById',
          models: 10,
          compiler: '5.9',
          anchor: 4_789,
          cost: 4_000,
        },
        { kind: 'add', caseName: 'orm/first', models: 10, compiler: '7.0', cost: 120 },
        { kind: 'remove', caseName: 'orm/gone', models: 500, compiler: '5.9', anchor: 300 },
      ],
    });
    expect(text).toContain('| orm/userById | 10 | 5.9 | 4,789 → 4,000 | lower the anchor |');
    expect(text).toContain('| orm/first | 10 | 7.0 | 120 | add an anchor for a new case |');
    expect(text).toContain('| orm/gone | 500 | 5.9 | 300 | remove the anchor of a deleted case |');
    expect(text).toContain('Run `pnpm type-perf:update` and commit `test/type-perf/budgets.json`');
  });
});
