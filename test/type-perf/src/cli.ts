import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { type } from 'arktype';
import { join, relative } from 'pathe';
import { hotSpots, TraceEvent, TraceType, traceTree } from './explain';
import { compilerVersion, measureAll, type Program, runTsc } from './measure';
import { report } from './report';
import {
  BudgetsFile,
  budgetFor,
  CLIENT_CASE,
  type CompilerName,
  CountsFile,
  caseCosts,
  compilerNames,
  countChanges,
  countsFile,
  lowerAnchors,
  type Measurement,
  overBudget,
  scalingFailures,
} from './rules';
import {
  budgetsPath,
  caseFile,
  countsPath,
  emitSchema,
  generatedDir,
  listCases,
  packageRoot,
  schemaSizes,
  writeProgram,
} from './workspace';

const defaultPolicy = { margin: 0.15, minimumHeadroom: 1000, maxGrowthWithSchema: 1.5 };

function readJson<T>(path: string, schema: { assert: (data: unknown) => T }): T {
  return schema.assert(JSON.parse(readFileSync(path, 'utf8')));
}

function writeJson(path: string, data: unknown): void {
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);
}

function versions(): Record<CompilerName, string> {
  return { '5.9': compilerVersion('5.9'), '7.0': compilerVersion('7.0') };
}

async function measureEverything(): Promise<Measurement[]> {
  for (const models of schemaSizes) {
    console.error(`Emitting the ${models}-model contract`);
    emitSchema(models);
  }
  const programs: Program[] = listCases().flatMap((caseName) =>
    schemaSizes.flatMap((models) =>
      compilerNames.map((compiler) => ({ caseName, models, compiler })),
    ),
  );
  console.error(`Checking ${programs.length} programs`);
  const measurements = await measureAll(programs);
  return measurements.sort(
    (a, b) =>
      a.caseName.localeCompare(b.caseName) ||
      a.models - b.models ||
      compilerNames.indexOf(a.compiler) - compilerNames.indexOf(b.compiler),
  );
}

function publish(text: string): void {
  console.log(text);
  const summary = process.env['GITHUB_STEP_SUMMARY'];
  if (summary !== undefined && summary !== '') appendFileSync(summary, text);
}

async function check(): Promise<number> {
  if (!existsSync(countsPath) || !existsSync(budgetsPath)) {
    console.error(
      'counts.json or budgets.json is missing. Run `pnpm type-perf:update` to create them.',
    );
    return 1;
  }
  const measurements = await measureEverything();
  const budgets = readJson(budgetsPath, BudgetsFile);
  const costs = caseCosts(measurements);
  const input = {
    costs,
    budgets,
    changes: countChanges(readJson(countsPath, CountsFile), countsFile(measurements, versions())),
    overBudget: overBudget(costs, budgets),
    scaling: scalingFailures(costs, budgets),
  };
  publish(report(input));
  return input.changes.length + input.overBudget.length + input.scaling.length === 0 ? 0 : 1;
}

async function update(): Promise<number> {
  const measurements = await measureEverything();
  const costs = caseCosts(measurements);
  const previous = existsSync(budgetsPath)
    ? readJson(budgetsPath, BudgetsFile)
    : { ...defaultPolicy, anchors: {} };
  const budgets = lowerAnchors(previous, costs);
  writeJson(countsPath, countsFile(measurements, versions()));
  writeJson(budgetsPath, budgets);
  const input = {
    costs,
    budgets,
    changes: [],
    overBudget: overBudget(costs, budgets),
    scaling: scalingFailures(costs, budgets),
  };
  console.log(report(input));
  console.error(
    `Wrote ${relative(process.cwd(), countsPath)}. Anchors in budgets.json only move down.`,
  );
  return input.overBudget.length + input.scaling.length === 0 ? 0 : 1;
}

const ExplainOptions = type({
  models: type('string.integer.parse').pipe((n) => {
    if (!schemaSizes.some((size) => size === n))
      throw new Error(`--models must be one of ${schemaSizes.join(', ')}`);
    return n;
  }),
  minMs: 'string.numeric.parse',
  top: 'string.integer.parse',
});

async function explain(args: readonly string[]): Promise<number> {
  const { positionals, values } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      models: { type: 'string', default: String(schemaSizes[schemaSizes.length - 1]) },
      'min-ms': { type: 'string', default: '10' },
      top: { type: 'string', default: '15' },
    },
  });
  const caseName = positionals[0];
  if (caseName === undefined || !listCases().includes(caseName)) {
    console.error('Usage: pnpm type-perf:explain <case> [--models N] [--min-ms N] [--top N]');
    console.error(`Cases: ${listCases().join(', ')}`);
    return 1;
  }
  const options = ExplainOptions.assert({
    models: values.models,
    minMs: values['min-ms'],
    top: values.top,
  });

  emitSchema(options.models);
  const measurements = await measureAll(
    compilerNames.flatMap((compiler) => [
      { caseName, models: options.models, compiler },
      { caseName: CLIENT_CASE, models: options.models, compiler },
    ]),
  );
  const budgets = existsSync(budgetsPath) ? readJson(budgetsPath, BudgetsFile) : undefined;
  const recorded = existsSync(countsPath) ? readJson(countsPath, CountsFile) : undefined;
  for (const cost of caseCosts(measurements).filter((c) => c.caseName === caseName)) {
    const anchor = budgets?.anchors[caseName]?.[String(options.models)]?.[cost.compiler];
    const client = recorded?.cases[CLIENT_CASE]?.[String(options.models)]?.[cost.compiler];
    const before = recorded?.cases[caseName]?.[String(options.models)]?.[cost.compiler];
    const recordedCost =
      client === undefined || before === undefined
        ? 'none'
        : (before.instantiations - client.instantiations).toLocaleString('en-US');
    console.log(
      `TypeScript ${cost.compiler}: ${caseName} costs ${cost.cost.toLocaleString('en-US')} instantiations on ${options.models} models` +
        ` (recorded in counts.json: ${recordedCost}; budget: ${anchor === undefined || budgets === undefined ? 'none' : budgetFor(anchor, budgets).toLocaleString('en-US')})`,
    );
  }

  const traceDir = join(generatedDir, 'traces', String(options.models), caseName);
  rmSync(traceDir, { recursive: true, force: true });
  await runTsc('5.9', ['-p', writeProgram(caseName, options.models), '--generateTrace', traceDir]);
  const events = TraceEvent.array().assert(
    JSON.parse(readFileSync(join(traceDir, 'trace.json'), 'utf8')),
  );
  const types = TraceType.array().assert(
    JSON.parse(readFileSync(join(traceDir, 'types.json'), 'utf8')),
  );
  const file = relative(packageRoot, caseFile(caseName));

  console.log(`\nWhere TypeScript 5.9 spends the most time relating types in ${file}:\n`);
  for (const line of hotSpots(events, types, file, options.top)) console.log(line);
  console.log(`\nChecks in ${file} that took at least ${options.minMs}ms:\n`);
  for (const line of traceTree(events, types, file, { minMs: options.minMs, maxDepth: 14 }))
    console.log(line);
  console.log(`\nThe full trace is in ${relative(process.cwd(), traceDir)}.`);
  return 0;
}

const [command, ...rest] = process.argv.slice(2);
const commands: Record<string, () => Promise<number>> = {
  check,
  update,
  explain: () => explain(rest),
};
const run = command === undefined ? undefined : commands[command];
if (run === undefined) {
  console.error('Usage: tsx src/cli.ts check | update | explain <case>');
  process.exitCode = 1;
} else {
  process.exitCode = await run();
}
