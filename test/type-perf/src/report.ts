import {
  type BudgetsFile,
  type BudgetUpdate,
  budgetFor,
  type Cost,
  type OverBudget,
  type ScalingFailure,
} from './rules';

export interface ReportInput {
  readonly costs: readonly Cost[];
  readonly budgets: BudgetsFile;
  readonly overBudget: readonly OverBudget[];
  readonly scaling: readonly ScalingFailure[];
  readonly updates: readonly BudgetUpdate[];
}

function formatted(value: number): string {
  return value.toLocaleString('en-US');
}

function table(header: readonly string[], rows: readonly (readonly string[])[]): string[] {
  return [
    `| ${header.join(' | ')} |`,
    `| ${header.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.join(' | ')} |`),
  ];
}

function updateRow(update: BudgetUpdate): string[] {
  switch (update.kind) {
    case 'lower':
      return [
        update.caseName,
        String(update.models),
        update.compiler,
        `${formatted(update.anchor)} → ${formatted(update.cost)}`,
        'lower the anchor',
      ];
    case 'add':
      return [
        update.caseName,
        String(update.models),
        update.compiler,
        formatted(update.cost),
        'add an anchor for a new case',
      ];
    case 'remove':
      return [
        update.caseName,
        String(update.models),
        update.compiler,
        formatted(update.anchor),
        'remove the anchor of a deleted case',
      ];
    case 'stopsGrowing':
      return [update.caseName, '', '', '', 'remove from `growsWithSchema`'];
  }
}

export function report(input: ReportInput): string {
  const lines = ['## Type-check performance', ''];
  const failed =
    input.overBudget.length > 0 || input.scaling.length > 0 || input.updates.length > 0;
  if (!failed) {
    lines.push(
      'Every case is within its budget and grows with the schema only where allowed, and `budgets.json` is up to date.',
      '',
    );
  }

  if (input.overBudget.length > 0) {
    const first = input.overBudget[0];
    lines.push(
      '### Over budget',
      '',
      'A case costs more instantiations than its budget, which is its anchor in `budgets.json` plus the allowed margin. The anchor is the lowest cost the case has had.',
      '',
      ...table(
        ['Case', 'Models', 'TypeScript', 'Cost', 'Anchor', 'Budget'],
        input.overBudget.map((o) => [
          o.caseName,
          String(o.models),
          o.compiler,
          formatted(o.cost),
          formatted(o.anchor),
          formatted(o.budget),
        ]),
      ),
      '',
      'To bring a case back under its budget:',
      '',
      `1. Run \`pnpm type-perf:explain ${first?.caseName} --models ${first?.models}\` to see where the case spends its time.`,
      '2. Run `git log -p -- test/type-perf/budgets.json` to find the commit that set the anchor. To find the changes that raised the cost since then, check out commits after it, run `pnpm build` and `pnpm type-perf:explain` on the case, and fix the largest contributor, even when it is an earlier change.',
      '3. If no fix brings the case under its budget, stop and ask the operator to raise its anchor in `test/type-perf/budgets.json`. Only a person edits that file.',
      '',
    );
  }

  if (input.scaling.length > 0) {
    lines.push(
      '### Grows with the schema',
      '',
      'A query must cost the same number of instantiations on every schema size. Only the cases listed in `growsWithSchema` in `budgets.json` may grow, and only by `maxGrowthWithSchema`.',
      '',
      ...table(
        ['Case', 'TypeScript', 'Small schema', 'Large schema', 'Limit', 'Rule'],
        input.scaling.map((s) => [
          s.caseName,
          s.compiler,
          formatted(s.small),
          formatted(s.large),
          formatted(s.limit),
          s.allowedToGrow ? 'listed in growsWithSchema' : 'must cost the same',
        ]),
      ),
      '',
      'Look for a type that walks every model, relation or default of the contract for each query, and make the query read only what belongs to its own model. Never add a case to `growsWithSchema`; only a person edits that list.',
      '',
      `Run \`pnpm type-perf:explain ${input.scaling[0]?.caseName} --models ${input.scaling[0]?.largeModels}\` to see which types depend on the size of the schema.`,
      '',
    );
  }

  if (input.updates.length > 0) {
    lines.push(
      '### Budgets out of date',
      '',
      'A case got cheaper, was added or was removed, so its budget can be tightened or recorded.',
      '',
      ...table(
        ['Case', 'Models', 'TypeScript', 'Instantiations', 'Update'],
        input.updates.map(updateRow),
      ),
      '',
      'Run `pnpm type-perf:update` and commit `test/type-perf/budgets.json`. The command only lowers anchors, adds anchors for new cases and removes anchors of deleted cases.',
      '',
    );
  }

  lines.push(
    '### Costs',
    '',
    'Instantiations each case adds to the client program, with the budget from `budgets.json`.',
    '',
    ...table(
      ['Case', 'Models', 'TypeScript', 'Cost', 'Budget'],
      input.costs.map((c) => {
        const anchor = input.budgets.anchors[c.caseName]?.[String(c.models)]?.[c.compiler];
        return [
          c.caseName,
          String(c.models),
          c.compiler,
          formatted(c.cost),
          anchor === undefined ? 'new' : formatted(budgetFor(anchor, input.budgets)),
        ];
      }),
    ),
  );
  return `${lines.join('\n')}\n`;
}
