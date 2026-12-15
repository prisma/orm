import { type } from 'arktype';

export const compilerNames = ['5.9', '7.0'] as const;
export type CompilerName = (typeof compilerNames)[number];

export const CLIENT_CASE = 'client';

export interface Measurement {
  readonly caseName: string;
  readonly models: number;
  readonly compiler: CompilerName;
  readonly instantiations: number;
}

export interface Cost {
  readonly caseName: string;
  readonly models: number;
  readonly compiler: CompilerName;
  readonly cost: number;
}

export const BudgetsFile = type({
  margin: 'number >= 0',
  minimumHeadroom: 'number.integer >= 0',
  maxGrowthWithSchema: 'number >= 1',
  'growsWithSchema?': 'string[]',
  anchors: type.Record(
    'string',
    type.Record('string', { '5.9?': 'number.integer >= 0', '7.0?': 'number.integer >= 0' }),
  ),
});
export type BudgetsFile = typeof BudgetsFile.infer;
export type BudgetPolicy = Omit<BudgetsFile, 'anchors'>;

function childOf<V>(record: Record<string, V>, key: string, create: () => NoInfer<V>): V {
  const existing = record[key];
  if (existing !== undefined) return existing;
  const created = create();
  record[key] = created;
  return created;
}

export function caseCosts(measurements: readonly Measurement[]): Cost[] {
  return measurements.map(({ caseName, models, compiler, instantiations }) => {
    if (caseName === CLIENT_CASE) return { caseName, models, compiler, cost: instantiations };
    const client = measurements.find(
      (m) => m.caseName === CLIENT_CASE && m.models === models && m.compiler === compiler,
    );
    if (client === undefined) {
      throw new Error(`no client measurement for ${models} models on TypeScript ${compiler}`);
    }
    return { caseName, models, compiler, cost: instantiations - client.instantiations };
  });
}

function sortedCosts(costs: readonly Cost[]): Cost[] {
  return [...costs].sort(
    (a, b) =>
      a.caseName.localeCompare(b.caseName) ||
      a.models - b.models ||
      compilerNames.indexOf(a.compiler) - compilerNames.indexOf(b.compiler),
  );
}

interface AnchorKey {
  readonly caseName: string;
  readonly models: number;
  readonly compiler: CompilerName;
}

export type BudgetUpdate =
  | (AnchorKey & { readonly kind: 'lower'; readonly anchor: number; readonly cost: number })
  | (AnchorKey & { readonly kind: 'add'; readonly cost: number })
  | (AnchorKey & { readonly kind: 'remove'; readonly anchor: number })
  | { readonly kind: 'stopsGrowing'; readonly caseName: string };

function anchorKey({ caseName, models, compiler }: AnchorKey): string {
  return `${caseName}\0${models}\0${compiler}`;
}

export function budgetUpdates(budgets: BudgetsFile, costs: readonly Cost[]): BudgetUpdate[] {
  const updates: BudgetUpdate[] = [];
  const measured = new Set<string>();
  for (const { caseName, models, compiler, cost } of sortedCosts(costs)) {
    measured.add(anchorKey({ caseName, models, compiler }));
    const anchor = budgets.anchors[caseName]?.[String(models)]?.[compiler];
    if (anchor === undefined) updates.push({ kind: 'add', caseName, models, compiler, cost });
    else if (cost < anchor)
      updates.push({ kind: 'lower', caseName, models, compiler, anchor, cost });
  }
  for (const [caseName, sizes] of Object.entries(budgets.anchors)) {
    for (const [size, byCompiler] of Object.entries(sizes)) {
      for (const compiler of compilerNames) {
        const anchor = byCompiler[compiler];
        const models = Number(size);
        if (anchor !== undefined && !measured.has(anchorKey({ caseName, models, compiler }))) {
          updates.push({ kind: 'remove', caseName, models, compiler, anchor });
        }
      }
    }
  }
  const growing = growingCases(costs);
  for (const caseName of budgets.growsWithSchema ?? []) {
    if (!growing.has(caseName)) updates.push({ kind: 'stopsGrowing', caseName });
  }
  return updates;
}

export function budgetFor(anchor: number, policy: BudgetPolicy): number {
  return anchor + Math.max(Math.round(anchor * policy.margin), policy.minimumHeadroom);
}

export interface OverBudget extends Cost {
  readonly anchor: number;
  readonly budget: number;
}

export function overBudget(costs: readonly Cost[], budgets: BudgetsFile): OverBudget[] {
  return costs.flatMap((cost) => {
    const anchor = budgets.anchors[cost.caseName]?.[String(cost.models)]?.[cost.compiler];
    if (anchor === undefined) return [];
    const budget = budgetFor(anchor, budgets);
    return cost.cost > budget ? [{ ...cost, anchor, budget }] : [];
  });
}

export interface ScalingFailure {
  readonly caseName: string;
  readonly compiler: CompilerName;
  readonly smallModels: number;
  readonly largeModels: number;
  readonly small: number;
  readonly large: number;
  readonly limit: number;
  readonly allowedToGrow: boolean;
}

interface SchemaSizeSpan {
  readonly smallest: Cost;
  readonly largest: Cost;
}

function schemaSizeSpans(costs: readonly Cost[]): SchemaSizeSpan[] {
  const groups = new Map<string, Cost[]>();
  for (const cost of costs) {
    if (cost.caseName === CLIENT_CASE) continue;
    const key = `${cost.caseName}\0${cost.compiler}`;
    groups.set(key, [...(groups.get(key) ?? []), cost]);
  }
  return [...groups.values()].flatMap((group) => {
    const sorted = [...group].sort((a, b) => a.models - b.models);
    const smallest = sorted[0];
    const largest = sorted[sorted.length - 1];
    if (smallest === undefined || largest === undefined || smallest === largest) return [];
    return [{ smallest, largest }];
  });
}

function growingCases(costs: readonly Cost[]): Set<string> {
  return new Set(
    schemaSizeSpans(costs)
      .filter(({ smallest, largest }) => largest.cost !== smallest.cost)
      .map(({ smallest }) => smallest.caseName),
  );
}

export function scalingFailures(costs: readonly Cost[], policy: BudgetPolicy): ScalingFailure[] {
  const allowed = new Set(policy.growsWithSchema ?? []);
  return schemaSizeSpans(costs).flatMap(({ smallest, largest }) => {
    const allowedToGrow = allowed.has(smallest.caseName);
    const limit = allowedToGrow
      ? smallest.cost +
        Math.max(
          Math.round(smallest.cost * (policy.maxGrowthWithSchema - 1)),
          policy.minimumHeadroom,
        )
      : smallest.cost;
    if (largest.cost <= limit) return [];
    return [
      {
        caseName: smallest.caseName,
        compiler: smallest.compiler,
        smallModels: smallest.models,
        largeModels: largest.models,
        small: smallest.cost,
        large: largest.cost,
        limit,
        allowedToGrow,
      },
    ];
  });
}

export function lowerAnchors(budgets: BudgetsFile, costs: readonly Cost[]): BudgetsFile {
  const anchors: BudgetsFile['anchors'] = {};
  const growing = [...growingCases(costs)].sort();
  const sorted = sortedCosts(costs);
  for (const { caseName, models, compiler, cost } of sorted) {
    const previous = budgets.anchors[caseName]?.[String(models)]?.[compiler];
    const byCompiler = childOf(
      childOf(anchors, caseName, () => ({})),
      String(models),
      () => ({}),
    );
    byCompiler[compiler] = previous === undefined ? cost : Math.min(previous, cost);
  }
  return {
    margin: budgets.margin,
    minimumHeadroom: budgets.minimumHeadroom,
    maxGrowthWithSchema: budgets.maxGrowthWithSchema,
    growsWithSchema: [...growing].filter(
      (caseName) =>
        budgets.growsWithSchema === undefined || budgets.growsWithSchema.includes(caseName),
    ),
    anchors,
  };
}
