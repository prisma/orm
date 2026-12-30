import { type } from 'arktype';

export const TraceEvent = type({
  ph: 'string',
  name: 'string',
  ts: 'number',
  'dur?': 'number',
  'args?': 'Record<string, unknown>',
});
export type TraceEvent = typeof TraceEvent.infer;

export const TraceType = type({
  id: 'number',
  'symbolName?': 'string',
  'aliasSymbolName?': 'string',
  'intrinsicName?': 'string',
  'display?': 'string',
  'firstDeclaration?': { path: 'string', start: { line: 'number' } },
});
export type TraceType = typeof TraceType.infer;

interface Node {
  readonly name: string;
  readonly args: Record<string, unknown>;
  readonly start: number;
  end: number;
  readonly children: Node[];
}

function lastSegments(path: string, count: number): string {
  return path.split('/').slice(-count).join('/');
}

function describeType(id: unknown, types: ReadonlyMap<number, TraceType>): string {
  const found = typeof id === 'number' ? types.get(id) : undefined;
  if (found === undefined) return `#${String(id)}`;
  const name = found.symbolName ?? found.aliasSymbolName ?? found.intrinsicName ?? `#${found.id}`;
  const display = found.display === undefined ? '' : ` "${found.display.slice(0, 160)}"`;
  const declaration =
    found.firstDeclaration === undefined
      ? ''
      : ` @${lastSegments(found.firstDeclaration.path, 2)}:${found.firstDeclaration.start.line}`;
  return `${name}${display}${declaration}`;
}

function describe(node: Node, types: ReadonlyMap<number, TraceType>): string {
  const { args } = node;
  const parts: string[] = [];
  if (typeof args['path'] === 'string') parts.push(lastSegments(args['path'], 3));
  if (args['kind'] !== undefined) parts.push(`kind=${String(args['kind'])}`);
  if (args['pos'] !== undefined) parts.push(`pos=${String(args['pos'])}`);
  if (args['sourceId'] !== undefined) parts.push(`source=${describeType(args['sourceId'], types)}`);
  if (args['targetId'] !== undefined) parts.push(`target=${describeType(args['targetId'], types)}`);
  if (args['id'] !== undefined) parts.push(`type=${describeType(args['id'], types)}`);
  return [node.name, ...parts].join(' ');
}

function buildForest(events: readonly TraceEvent[]): Node[] {
  const nodes: Node[] = [];
  const open: Node[] = [];
  const ordered = [...events].sort((a, b) => a.ts - b.ts || (a.ph === 'E' ? -1 : 1));
  for (const event of ordered) {
    if (event.ph === 'X') {
      nodes.push({
        name: event.name,
        args: event.args ?? {},
        start: event.ts,
        end: event.ts + (event.dur ?? 0),
        children: [],
      });
    } else if (event.ph === 'B') {
      open.push({
        name: event.name,
        args: event.args ?? {},
        start: event.ts,
        end: event.ts,
        children: [],
      });
    } else if (event.ph === 'E') {
      const node = open.pop();
      if (node !== undefined) {
        node.end = event.ts;
        nodes.push(node);
      }
    }
  }
  nodes.sort((a, b) => a.start - b.start || b.end - a.end);
  const roots: Node[] = [];
  const stack: Node[] = [];
  for (const node of nodes) {
    while (stack.length > 0 && (stack.at(-1)?.end ?? 0) <= node.start) stack.pop();
    const parent = stack.at(-1);
    if (parent === undefined) roots.push(node);
    else parent.children.push(node);
    stack.push(node);
  }
  return roots;
}

function caseRoot(events: readonly TraceEvent[], caseFile: string): Node {
  const root = buildForest(events).find(
    (node) =>
      node.name === 'checkSourceFile' &&
      typeof node.args['path'] === 'string' &&
      node.args['path'].endsWith(caseFile),
  );
  if (root === undefined) throw new Error(`the trace has no checkSourceFile event for ${caseFile}`);
  return root;
}

function milliseconds(node: Node): number {
  return (node.end - node.start) / 1000;
}

export function traceTree(
  events: readonly TraceEvent[],
  types: readonly TraceType[],
  caseFile: string,
  options: { readonly minMs: number; readonly maxDepth: number },
): string[] {
  const byId = new Map(types.map((t) => [t.id, t]));
  const lines: string[] = [];
  const walk = (node: Node, depth: number): void => {
    const ms = milliseconds(node);
    if (ms < options.minMs || depth > options.maxDepth) return;
    lines.push(`${'  '.repeat(depth)}${ms.toFixed(0)}ms ${describe(node, byId)}`);
    for (const child of node.children) walk(child, depth + 1);
  };
  walk(caseRoot(events, caseFile), 0);
  return lines;
}

const hotSpotEvents = new Set(['structuredTypeRelatedTo', 'getVariancesWorker']);

export function hotSpots(
  events: readonly TraceEvent[],
  types: readonly TraceType[],
  caseFile: string,
  limit: number,
): string[] {
  const byId = new Map(types.map((t) => [t.id, t]));
  const totals = new Map<string, { ms: number; times: number }>();
  const walk = (node: Node): void => {
    if (hotSpotEvents.has(node.name)) {
      const key = describe(node, byId);
      const total = totals.get(key) ?? { ms: 0, times: 0 };
      totals.set(key, { ms: total.ms + milliseconds(node), times: total.times + 1 });
    }
    for (const child of node.children) walk(child);
  };
  walk(caseRoot(events, caseFile));
  return [...totals.entries()]
    .sort((a, b) => b[1].ms - a[1].ms)
    .slice(0, limit)
    .map(
      ([key, { ms, times }]) =>
        `${ms.toFixed(0)}ms ${key} (${times} ${times === 1 ? 'time' : 'times'})`,
    );
}
