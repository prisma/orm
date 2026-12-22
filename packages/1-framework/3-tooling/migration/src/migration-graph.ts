import { compareCodeUnits } from '@internal/contract/hashing-utils';
import type { MigrationPackage } from '@internal/framework-components/control';
import { ifDefined } from '@internal/utils/defined';
import { EMPTY_CONTRACT_HASH } from './constants';
import type { MigrationEdge, MigrationGraph } from './graph';
import { bfs } from './graph-ops';

/** Forward-edge neighbours: edge `e` from `n` visits `e.to` next. */
function forwardNeighbours(graph: MigrationGraph, node: string) {
  return (graph.forwardChain.get(node) ?? []).map((edge) => ({ next: edge.to, edge }));
}

/**
 * Forward-edge neighbours, sorted by the deterministic tie-break.
 * Used by path-finding so the resulting shortest path is stable across runs.
 */
function sortedForwardNeighbours(graph: MigrationGraph, node: string) {
  return sortedNeighbors(graph.forwardChain.get(node) ?? []).map((edge) => ({
    next: edge.to,
    edge,
  }));
}

/** Reverse-edge neighbours: edge `e` from `n` visits `e.from` next. */
function reverseNeighbours(graph: MigrationGraph, node: string) {
  return (graph.reverseChain.get(node) ?? []).map((edge) => ({ next: edge.from, edge }));
}

function appendEdge(map: Map<string, MigrationEdge[]>, key: string, entry: MigrationEdge): void {
  const bucket = map.get(key);
  if (bucket) bucket.push(entry);
  else map.set(key, [entry]);
}

export function reconstructGraph(packages: readonly MigrationPackage[]): MigrationGraph {
  const nodes = new Set<string>();
  const forwardChain = new Map<string, MigrationEdge[]>();
  const reverseChain = new Map<string, MigrationEdge[]>();
  const migrationByHash = new Map<string, MigrationEdge>();

  for (const pkg of packages) {
    // Manifest `from` is `string | null` (null = baseline). The graph layer
    // is the signature/path layer where "no prior state" is encoded as the
    // EMPTY_CONTRACT_HASH sentinel; bridge here so pathfinding stays string-
    // keyed.
    const from = pkg.metadata.from ?? EMPTY_CONTRACT_HASH;
    const { to } = pkg.metadata;

    nodes.add(from);
    nodes.add(to);

    const migration: MigrationEdge = {
      from,
      to,
      migrationHash: pkg.metadata.migrationHash,
      dirName: pkg.dirName,
      createdAt: pkg.metadata.createdAt,
      invariants: pkg.metadata.providedInvariants,
    };

    if (!migrationByHash.has(migration.migrationHash)) {
      migrationByHash.set(migration.migrationHash, migration);
    }

    appendEdge(forwardChain, from, migration);
    appendEdge(reverseChain, to, migration);
  }

  return { nodes, forwardChain, reverseChain, migrationByHash };
}

// ---------------------------------------------------------------------------
// Deterministic tie-breaking for BFS neighbour order.
// Used by path-finders only; not a general-purpose utility.
// Ordering: createdAt → to → migrationHash, each by character code, so every
// machine picks the same route whatever its locale.
// ---------------------------------------------------------------------------

function compareTieBreak(a: MigrationEdge, b: MigrationEdge): number {
  return (
    compareCodeUnits(a.createdAt, b.createdAt) ||
    compareCodeUnits(a.to, b.to) ||
    compareCodeUnits(a.migrationHash, b.migrationHash)
  );
}

function sortedNeighbors(edges: readonly MigrationEdge[]): readonly MigrationEdge[] {
  return [...edges].sort(compareTieBreak);
}

function compareUsefulFirst(
  a: { readonly useful: boolean },
  b: { readonly useful: boolean },
): number {
  return Number(b.useful) - Number(a.useful);
}

/**
 * Find the shortest path from `fromHash` to `toHash` using BFS over the
 * contract-hash graph. Returns the ordered list of edges, or null if no path
 * exists. Returns an empty array when `fromHash === toHash` (no-op).
 *
 * Neighbor ordering is deterministic via the tie-break sort key:
 * createdAt → to → migrationHash.
 */
export function findPath(
  graph: MigrationGraph,
  fromHash: string,
  toHash: string,
): readonly MigrationEdge[] | null {
  if (fromHash === toHash) return [];

  const parents = new Map<string, { parent: string; edge: MigrationEdge }>();
  for (const step of bfs([fromHash], (n) => sortedForwardNeighbours(graph, n))) {
    if (step.parent !== null && step.incomingEdge !== null) {
      parents.set(step.state, { parent: step.parent, edge: step.incomingEdge });
    }
    if (step.state === toHash) {
      const path: MigrationEdge[] = [];
      let cur = toHash;
      let p = parents.get(cur);
      while (p) {
        path.push(p.edge);
        cur = p.parent;
        p = parents.get(cur);
      }
      path.reverse();
      return path;
    }
  }

  return null;
}

/**
 * Find the shortest path from `fromHash` to `toHash` whose edges collectively
 * cover every invariant in `required`. Returns `null` when no such path exists
 * (either `fromHash`→`toHash` is structurally unreachable, or every reachable
 * path leaves at least one required invariant uncovered). When `required` is
 * empty, delegates to `findPath` so the result is byte-identical for that case.
 *
 * Algorithm: BFS over `(node, coveredSubset, lastSelfEdgeRank)` states with state-level dedup.
 * The covered subset is a `Set<string>` of invariant ids; `lastSelfEdgeRank` is the tie-break rank
 * of the last self-edge taken since arriving at the node, -1 if none. The dedup key is the JSON
 * encoding of `[node, sortedCoveredIds, lastSelfEdgeRank]`.
 *
 * At a node the search takes self-edges only in ascending tie-break order, and only when they
 * cover a still-needed invariant. It never enqueues a state that provably cannot reach the goal:
 * its node does not reach `toHash`, or for some invariant it still lacks, it can no longer reach a
 * migration providing the invariant on a route to the target. A self-edge the state has passed
 * over is out of reach until the search leaves the node. Neither rule changes the returned path;
 * ADR 208 gives the argument.
 *
 * Neighbour ordering: edges covering a still-needed invariant come first, then `compareTieBreak`.
 * Whether a route is found, and that it is shortest, does not depend on this order. Which of several
 * equally short routes is returned does, and it stays the route earlier releases returned only
 * while `rankSelfEdges` ranks self-edges by the same `compareTieBreak`.
 */
export function findPathWithInvariants(
  graph: MigrationGraph,
  fromHash: string,
  toHash: string,
  required: ReadonlySet<string>,
): readonly MigrationEdge[] | null {
  if (required.size === 0) {
    return findPath(graph, fromHash, toHash);
  }

  interface InvState {
    readonly node: string;
    readonly covered: ReadonlySet<string>;
    readonly lastSelfEdgeRank: number;
  }
  const stateKey = (s: InvState): string =>
    JSON.stringify([s.node, [...s.covered].sort(), s.lastSelfEdgeRank]);

  const reachesTarget = collectNodesReaching(graph, [toHash]);
  const selfEdgeRankOf = rankSelfEdges(graph);
  const reachability = collectProviderReachability(graph, required, reachesTarget, selfEdgeRankOf);
  const requiredIds = [...required];
  const canStillReachProvider = (inv: string, s: InvState): boolean =>
    reachability.reachesProviderAfterLeaving.get(inv)?.has(s.node) === true ||
    (reachability.lastSelfEdgeProviderRank.get(inv)?.get(s.node) ?? -1) > s.lastSelfEdgeRank;
  const cannotReachGoal = (s: InvState): boolean =>
    !reachesTarget.has(s.node) ||
    requiredIds.some((inv) => !s.covered.has(inv) && !canStillReachProvider(inv, s));

  const start: InvState = { node: fromHash, covered: new Set(), lastSelfEdgeRank: -1 };
  if (cannotReachGoal(start)) return null;

  const respectsSelfEdgeOrder = (s: InvState, edge: MigrationEdge, useful: boolean): boolean =>
    edge.from !== edge.to || (useful && (selfEdgeRankOf.get(edge) ?? -1) > s.lastSelfEdgeRank);

  const neighbours = (s: InvState): Iterable<{ next: InvState; edge: MigrationEdge }> => {
    const outgoing = graph.forwardChain.get(s.node) ?? [];
    if (outgoing.length === 0) return [];
    return [...outgoing]
      .map((edge) => {
        let useful = false;
        let next: Set<string> | null = null;
        for (const inv of edge.invariants) {
          if (required.has(inv) && !s.covered.has(inv)) {
            if (next === null) next = new Set(s.covered);
            next.add(inv);
            useful = true;
          }
        }
        const nextState: InvState = {
          node: edge.to,
          covered: next ?? s.covered,
          lastSelfEdgeRank: selfEdgeRankOf.get(edge) ?? -1,
        };
        return { edge, useful, nextState };
      })
      .filter(
        ({ edge, useful, nextState }) =>
          respectsSelfEdgeOrder(s, edge, useful) && !cannotReachGoal(nextState),
      )
      .sort((a, b) => compareUsefulFirst(a, b) || compareTieBreak(a.edge, b.edge))
      .map(({ edge, nextState }) => ({ next: nextState, edge }));
  };

  // Path reconstruction is consumer-side, keyed on stateKey, same shape as
  // findPath's parents map.
  const parents = new Map<string, { parentKey: string; edge: MigrationEdge }>();
  for (const step of bfs<InvState, MigrationEdge>([start], neighbours, stateKey)) {
    const curKey = stateKey(step.state);
    if (step.parent !== null && step.incomingEdge !== null) {
      parents.set(curKey, { parentKey: stateKey(step.parent), edge: step.incomingEdge });
    }
    if (step.state.node === toHash && step.state.covered.size === required.size) {
      const path: MigrationEdge[] = [];
      let cur: string | undefined = curKey;
      while (cur !== undefined) {
        const p = parents.get(cur);
        if (!p) break;
        path.push(p.edge);
        cur = p.parentKey;
      }
      path.reverse();
      return path;
    }
  }

  return null;
}

/**
 * Reverse-BFS over `reverseChain` from `seeds` to collect every node from which some seed is
 * reachable (inclusive of the seeds themselves).
 */
function collectNodesReaching(graph: MigrationGraph, seeds: Iterable<string>): Set<string> {
  const reached = new Set<string>();
  for (const step of bfs(seeds, (n) => reverseNeighbours(graph, n))) {
    reached.add(step.state);
  }
  return reached;
}

/**
 * Each self-edge's position among its node's self-edges in `compareTieBreak` order, the order in
 * which `findPathWithInvariants` explores useful neighbours.
 */
function rankSelfEdges(graph: MigrationGraph): ReadonlyMap<MigrationEdge, number> {
  const ranks = new Map<MigrationEdge, number>();
  for (const [node, edges] of graph.forwardChain) {
    const selfEdges = sortedNeighbors(edges.filter((edge) => edge.to === node));
    for (const [rank, edge] of selfEdges.entries()) ranks.set(edge, rank);
  }
  return ranks;
}

interface ProviderReachability {
  /**
   * Per invariant, the nodes that have a migration to a different node which either provides the
   * invariant on a route to the target or leads to a node that can reach such a migration.
   */
  readonly reachesProviderAfterLeaving: ReadonlyMap<string, ReadonlySet<string>>;
  /** Per invariant and node, the highest rank of a self-edge there that provides it. */
  readonly lastSelfEdgeProviderRank: ReadonlyMap<string, ReadonlyMap<string, number>>;
}

function collectProviderReachability(
  graph: MigrationGraph,
  required: ReadonlySet<string>,
  reachesTarget: ReadonlySet<string>,
  selfEdgeRankOf: ReadonlyMap<MigrationEdge, number>,
): ProviderReachability {
  const providerSources = new Map<string, string[]>();
  const lastSelfEdgeProviderRank = new Map<string, Map<string, number>>();
  for (const edges of graph.forwardChain.values()) {
    for (const edge of edges) {
      if (!reachesTarget.has(edge.to)) continue;
      for (const inv of edge.invariants) {
        if (!required.has(inv)) continue;
        const sources = providerSources.get(inv);
        if (sources) sources.push(edge.from);
        else providerSources.set(inv, [edge.from]);
        const rank = selfEdgeRankOf.get(edge);
        if (rank === undefined) continue;
        const ranks = lastSelfEdgeProviderRank.get(inv) ?? new Map<string, number>();
        ranks.set(edge.from, Math.max(rank, ranks.get(edge.from) ?? -1));
        lastSelfEdgeProviderRank.set(inv, ranks);
      }
    }
  }

  const reachesProviderAfterLeaving = new Map<string, ReadonlySet<string>>();
  for (const [inv, sources] of providerSources) {
    const reachesProvider = collectNodesReaching(graph, sources);
    const nodes = new Set<string>();
    for (const edges of graph.forwardChain.values()) {
      for (const edge of edges) {
        if (edge.from === edge.to) continue;
        const providesHere = edge.invariants.includes(inv) && reachesTarget.has(edge.to);
        if (providesHere || reachesProvider.has(edge.to)) nodes.add(edge.from);
      }
    }
    reachesProviderAfterLeaving.set(inv, nodes);
  }
  return { reachesProviderAfterLeaving, lastSelfEdgeProviderRank };
}

export interface PathDecision {
  readonly selectedPath: readonly MigrationEdge[];
  readonly fromHash: string;
  readonly toHash: string;
  readonly alternativeCount: number;
  readonly tieBreakReasons: readonly string[];
  readonly refName?: string;
  /** The caller-supplied required invariant set, sorted ascending. */
  readonly requiredInvariants: readonly string[];
  /**
   * The subset of `requiredInvariants` actually covered by edges on
   * `selectedPath`. Always a subset of `requiredInvariants` (when the path
   * is satisfying, equal to it); always derived from `selectedPath`.
   */
  readonly satisfiedInvariants: readonly string[];
}

/**
 * Outcome of {@link findPathWithDecision}. The pathfinder distinguishes
 * three cases up front so callers don't re-derive structural reachability:
 *
 * - `ok` — a path covering `required` exists; `decision` carries the
 *   selection metadata and per-edge invariants.
 * - `unreachable` — `from`→`to` has no structural path. Mapped by callers
 *   to the no-path diagnostic (`MIGRATION.PATH_UNREACHABLE`).
 * - `unsatisfiable` — `from`→`to` is structurally reachable but no path
 *   covers every required invariant; it carries {@link UnsatisfiedInvariants},
 *   so callers raising `MIGRATION.NO_INVARIANT_PATH` don't search again.
 *   Only emitted when `required` is non-empty.
 */
export type FindPathOutcome =
  | { readonly kind: 'ok'; readonly decision: PathDecision }
  | { readonly kind: 'unreachable' }
  | ({ readonly kind: 'unsatisfiable' } & UnsatisfiedInvariants);

/**
 * Why no route from one contract to another provides every required invariant.
 *
 * - `structuralPath`: the route taken when invariants are ignored (`findPath`), empty when there is none.
 * - `missing`: the required ids no route provides; empty when each is on some route but no one
 *   route provides them all.
 * - `providedBy`: the ids a migration added on every route, such as one from the target to
 *   itself, must provide, sorted, each with the migrations that provide it, on a route or not:
 *   `missing` when one route provides all the others, otherwise every required id the structural
 *   path does not provide.
 */
export interface UnsatisfiedInvariants {
  readonly structuralPath: readonly MigrationEdge[];
  readonly missing: readonly string[];
  readonly providedBy: readonly {
    readonly invariantId: string;
    readonly edges: readonly MigrationEdge[];
  }[];
}

/** {@link UnsatisfiedInvariants} for `required` on the routes from `fromHash` to `toHash`. */
export function unsatisfiedInvariants(
  graph: MigrationGraph,
  fromHash: string,
  toHash: string,
  required: ReadonlySet<string>,
  structuralPath: readonly MigrationEdge[] = findPath(graph, fromHash, toHash) ?? [],
): UnsatisfiedInvariants {
  const onStructuralPath = new Set(structuralPath.flatMap((edge) => edge.invariants));
  const reachesTarget = collectNodesReaching(graph, [toHash]);
  const afterOrigin = new Set<string>();
  for (const step of bfs([fromHash], (n) => forwardNeighbours(graph, n))) {
    afterOrigin.add(step.state);
  }
  const edges = [...graph.forwardChain.values()].flat();
  const providers = (id: string) =>
    sortedNeighbors(edges.filter((edge) => edge.invariants.includes(id)));
  const onSomeRoute = (edge: MigrationEdge) =>
    afterOrigin.has(edge.from) && reachesTarget.has(edge.to);
  const ids = [...required].sort();
  const missing = ids.filter((id) => !providers(id).some(onSomeRoute));
  const rest = new Set(ids.filter((id) => !missing.includes(id)));
  const toProvide =
    findPathWithInvariants(graph, fromHash, toHash, rest) !== null
      ? missing
      : ids.filter((id) => !onStructuralPath.has(id));
  return {
    structuralPath,
    missing,
    providedBy: toProvide.map((invariantId) => ({ invariantId, edges: providers(invariantId) })),
  };
}

/**
 * Routing context for {@link findPathWithDecision}. Both fields are optional;
 * `refName` is only used to decorate the resulting `PathDecision` for the
 * JSON envelope, and `required` defaults to an empty set (purely structural
 * routing). They are passed via a single options object so the call sites
 * cannot silently swap two adjacent string parameters.
 */
export interface FindPathWithDecisionOptions {
  readonly refName?: string;
  readonly required?: ReadonlySet<string>;
}

/**
 * Find the shortest path from `fromHash` to `toHash` and return structured
 * path-decision metadata for machine-readable output. When `required` is
 * non-empty, the returned path is the shortest one whose edges collectively
 * cover every required invariant.
 *
 * The discriminated return type tells the caller *why* a path could not be
 * found, so the CLI can pick the right structured error without re-running
 * a structural BFS.
 */
export function findPathWithDecision(
  graph: MigrationGraph,
  fromHash: string,
  toHash: string,
  options: FindPathWithDecisionOptions = {},
): FindPathOutcome {
  const { refName, required = new Set<string>() } = options;
  const requiredInvariants = [...required].sort();

  if (fromHash === toHash && required.size === 0) {
    return {
      kind: 'ok',
      decision: {
        selectedPath: [],
        fromHash,
        toHash,
        alternativeCount: 0,
        tieBreakReasons: [],
        requiredInvariants,
        satisfiedInvariants: [],
        ...ifDefined('refName', refName),
      },
    };
  }

  const path = findPathWithInvariants(graph, fromHash, toHash, required);
  if (!path) {
    if (required.size === 0) {
      return { kind: 'unreachable' };
    }
    const structuralPath = findPath(graph, fromHash, toHash);
    if (structuralPath === null) {
      return { kind: 'unreachable' };
    }
    return {
      kind: 'unsatisfiable',
      ...unsatisfiedInvariants(graph, fromHash, toHash, required, structuralPath),
    };
  }

  const satisfiedInvariants = computeSatisfiedInvariants(required, path);

  // Single reverse BFS marks every node from which `toHash` is reachable.
  // Replaces a per-edge `findPath(e.to, toHash)` call inside the loop below,
  // which made the whole function O(|path| · (V + E)) instead of O(V + E).
  const reachesTarget = collectNodesReaching(graph, [toHash]);
  const coveragePrefixes = requiredCoveragePrefixes(required, path);

  const tieBreakReasons: string[] = [];
  let alternativeCount = 0;

  for (const [i, edge] of path.entries()) {
    const outgoing = graph.forwardChain.get(edge.from);
    if (!outgoing || outgoing.length <= 1) continue;
    const reachable = outgoing.filter((e) => reachesTarget.has(e.to));
    if (reachable.length <= 1) continue;

    let comparisonPool: readonly MigrationEdge[] = reachable;
    if (required.size > 0) {
      // coveragePrefixes is built one-per-edge from path, so the index is
      // always in range here; the explicit guard keeps the type narrowed
      // without a non-null assertion.
      const prefixSet = coveragePrefixes[i];
      if (prefixSet === undefined) continue;
      comparisonPool = invariantViableAlternativesAtStep(required, prefixSet, reachable);
    }

    alternativeCount += reachable.length - 1;
    const sorted = sortedNeighbors(reachable);
    if (sorted[0]?.migrationHash !== edge.migrationHash) continue;
    if (!reachable.some((e) => e.migrationHash !== edge.migrationHash)) continue;

    const sortedViable = sortedNeighbors(comparisonPool);
    if (
      sortedViable.length > 1 &&
      sortedViable[0]?.migrationHash === edge.migrationHash &&
      sortedViable.some((e) => e.migrationHash !== edge.migrationHash)
    ) {
      tieBreakReasons.push(
        `at ${edge.from}: ${comparisonPool.length} candidates, selected by tie-break`,
      );
    }
  }

  return {
    kind: 'ok',
    decision: {
      selectedPath: path,
      fromHash,
      toHash,
      alternativeCount,
      tieBreakReasons,
      requiredInvariants,
      satisfiedInvariants,
      ...ifDefined('refName', refName),
    },
  };
}

function computeSatisfiedInvariants(
  required: ReadonlySet<string>,
  path: readonly MigrationEdge[],
): readonly string[] {
  if (required.size === 0) return [];
  const covered = new Set<string>();
  for (const edge of path) {
    for (const inv of edge.invariants) {
      if (required.has(inv)) covered.add(inv);
    }
  }
  return [...covered].sort();
}

/**
 * For each edge on path, invariant coverage accumulated from earlier edges only —
 * `(required ∩ ∪_{j<i} path[j].invariants)` represented as cumulative set along `required`,
 * keyed as "full set of required ids satisfied before taking path[i]".
 */
function requiredCoveragePrefixes(
  required: ReadonlySet<string>,
  path: readonly MigrationEdge[],
): readonly ReadonlySet<string>[] {
  const prefixes: ReadonlySet<string>[] = [];
  const acc = new Set<string>();
  for (const edge of path) {
    prefixes.push(new Set(acc));
    for (const inv of edge.invariants) {
      if (required.has(inv)) acc.add(inv);
    }
  }
  return prefixes;
}

function invariantViableAlternativesAtStep(
  required: ReadonlySet<string>,
  coverageBeforeTakingEdge: ReadonlySet<string>,
  outgoing: readonly MigrationEdge[],
): readonly MigrationEdge[] {
  if (required.size === 0) return [...outgoing];
  return outgoing.filter((e) =>
    [...required].every((id) => coverageBeforeTakingEdge.has(id) || e.invariants.includes(id)),
  );
}

export function detectCycles(graph: MigrationGraph): readonly string[][] {
  const WHITE = 0;
  const GRAY = 1;
  const BLACK = 2;

  const color = new Map<string, number>();
  const parentMap = new Map<string, string | null>();
  const cycles: string[][] = [];

  for (const node of graph.nodes) {
    color.set(node, WHITE);
  }

  // Iterative three-color DFS. A frame is (node, outgoing edges, next-index).
  interface Frame {
    node: string;
    outgoing: readonly MigrationEdge[];
    index: number;
  }
  const stack: Frame[] = [];

  function pushFrame(u: string): void {
    color.set(u, GRAY);
    stack.push({ node: u, outgoing: graph.forwardChain.get(u) ?? [], index: 0 });
  }

  for (const root of graph.nodes) {
    if (color.get(root) !== WHITE) continue;
    parentMap.set(root, null);
    pushFrame(root);

    while (stack.length > 0) {
      // biome-ignore lint/style/noNonNullAssertion: stack.length > 0 should guarantee that this cannot be undefined
      const frame = stack[stack.length - 1]!;
      if (frame.index >= frame.outgoing.length) {
        color.set(frame.node, BLACK);
        stack.pop();
        continue;
      }
      // biome-ignore lint/style/noNonNullAssertion: the early-continue above guarantees frame.index < frame.outgoing.length here, so this is defined
      const edge = frame.outgoing[frame.index++]!;
      const v = edge.to;
      const vColor = color.get(v);
      if (vColor === GRAY) {
        const cycle: string[] = [v];
        let cur = frame.node;
        while (cur !== v) {
          cycle.push(cur);
          cur = parentMap.get(cur) ?? v;
        }
        cycle.reverse();
        cycles.push(cycle);
      } else if (vColor === WHITE) {
        parentMap.set(v, frame.node);
        pushFrame(v);
      }
    }
  }

  return cycles;
}

export function detectOrphans(graph: MigrationGraph): readonly MigrationEdge[] {
  if (graph.nodes.size === 0) return [];

  const reachable = new Set<string>();
  const startNodes: string[] = [];

  if (graph.forwardChain.has(EMPTY_CONTRACT_HASH)) {
    startNodes.push(EMPTY_CONTRACT_HASH);
  } else {
    const allTargets = new Set<string>();
    for (const edges of graph.forwardChain.values()) {
      for (const edge of edges) {
        allTargets.add(edge.to);
      }
    }
    for (const node of graph.nodes) {
      if (!allTargets.has(node)) {
        startNodes.push(node);
      }
    }
  }

  for (const step of bfs(startNodes, (n) => forwardNeighbours(graph, n))) {
    reachable.add(step.state);
  }

  const orphans: MigrationEdge[] = [];
  for (const [from, migrations] of graph.forwardChain) {
    if (!reachable.has(from)) {
      orphans.push(...migrations);
    }
  }

  return orphans;
}

/**
 * Where the history that starts at `hash` ends: of the contracts reachable from it, those from which
 * no migration leads anywhere it cannot come back from, sorted. A plain chain ends at its last
 * contract. A rollback makes a cycle, and a cycle no migration leaves ends at every contract in it,
 * except that a cycle `hash` itself is in ends at `hash`: a database there went back on purpose.
 */
export function historyEndsFrom(graph: MigrationGraph, hash: string): readonly string[] {
  const reachableFrom = (node: string) =>
    new Set(
      Array.from(
        bfs([node], (n) => forwardNeighbours(graph, n)),
        (step) => step.state,
      ),
    );
  const reach = new Map(Array.from(reachableFrom(hash), (node) => [node, reachableFrom(node)]));
  const ends = new Set<string>();
  for (const [node, reached] of reach) {
    const isFinal = [...reached].every((other) => reach.get(other)?.has(node));
    if (!isFinal) continue;
    ends.add(reached.has(hash) ? hash : node);
  }
  return [...ends].sort();
}
