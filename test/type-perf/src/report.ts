import {
  type BudgetsFile,
  budgetFor,
  type Cost,
  type CountChange,
  type OverBudget,
  type ScalingFailure,
} from './rules';

export interface ReportInput {
  readonly costs: readonly Cost[];
  readonly budgets: BudgetsFile;
  readonly changes: readonly CountChange[];
  readonly overBudget: readonly OverBudget[];
  readonly scaling: readonly ScalingFailure[];
}

function formatted(value: number | string | undefined): string {
  if (value === undefined) return '–';
  return typeof value === 'number' ? value.toLocaleString('en-US') : value;
}

function difference(change: CountChange): string {
  if (change.before === undefined) return 'new';
  if (change.after === undefined) return 'removed';
  if (typeof change.before !== 'number' || typeof change.after !== 'number') return 'changed';
  const delta = change.after - change.before;
  const percent =
    change.before === 0
      ? ''
      : ` (${delta > 0 ? '+' : ''}${((delta / change.before) * 100).toFixed(1)}%)`;
  return `${delta > 0 ? '+' : ''}${delta.toLocaleString('en-US')}${percent}`;
}

function table(header: readonly string[], rows: readonly (readonly string[])[]): string[] {
  return [
    `| ${header.join(' | ')} |`,
    `| ${header.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.join(' | ')} |`),
  ];
}

export function report(input: ReportInput): string {
  const lines = ['## Type-check performance', ''];
  const failed =
    input.overBudget.length > 0 || input.scaling.length > 0 || input.changes.length > 0;
  if (!failed) {
    lines.push('Type-check costs match `counts.json` and are within their budgets.', '');
  }

  if (input.overBudget.length > 0) {
    lines.push(
      '### Over budget',
      '',
      'A case costs more instantiations than its budget, which is its anchor in `budgets.json` plus the allowed margin.',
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
      `1. Run \`pnpm type-perf:explain ${input.overBudget[0]?.caseName} --models ${input.overBudget[0]?.models}\` to see where the case spends its time.`,
      '2. Run `git log -p -- test/type-perf/counts.json` to see which changes raised the case since its anchor. Fix the largest contributor, even when it is an earlier change.',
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

  if (input.changes.length > 0) {
    lines.push(
      '### Counts differ from counts.json',
      '',
      ...table(
        ['Case', 'Models', 'TypeScript', 'Metric', 'Recorded', 'Measured', 'Change'],
        input.changes.map((c) => [
          c.caseName,
          c.metric === 'version' ? '' : String(c.models),
          c.compiler,
          c.metric,
          formatted(c.before),
          formatted(c.after),
          difference(c),
        ]),
      ),
      '',
      'Run `pnpm type-perf:update` and commit `test/type-perf/counts.json`, so the history of that file shows which change moved each count.',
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
