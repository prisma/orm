import {
  errorNoInvariantPath,
  type MigrationToolsError,
  type NoInvariantPath,
  type NoInvariantPathStructuralEdge,
} from '@internal/migration-tools/errors';
import type { MigrationEdge, MigrationGraph } from '@internal/migration-tools/graph';
import { findPathWithDecision } from '@internal/migration-tools/migration-graph';
import { ifDefined } from '@internal/utils/defined';
import { toStructuralEdge } from '../../utils/command-helpers';
import {
  type CliInvocation,
  selfDataMigrationText,
  transformsText,
} from '../../utils/printed-command';
import { newMigrationAt } from './graph-queries';

/**
 * The path from `fromHash` to `targetHash` when invariants are ignored, or none. A space with no
 * signature starts from the empty contract's hash, so the path is found even then.
 */
export function structuralPathOf(
  graph: MigrationGraph,
  fromHash: string,
  targetHash: string,
): readonly NoInvariantPathStructuralEdge[] {
  const structural = findPathWithDecision(graph, fromHash, targetHash, {
    required: new Set<string>(),
  });
  return structural.kind === 'ok' ? structural.decision.selectedPath.map(toStructuralEdge) : [];
}

function nodesReached(
  start: string,
  edgesAt: (hash: string) => readonly MigrationEdge[] | undefined,
  next: (edge: MigrationEdge) => string,
): ReadonlySet<string> {
  const reached = new Set([start]);
  const queue = [start];
  for (let hash = queue.shift(); hash !== undefined; hash = queue.shift()) {
    for (const edge of edgesAt(hash) ?? []) {
      const node = next(edge);
      if (!reached.has(node)) {
        reached.add(node);
        queue.push(node);
      }
    }
  }
  return reached;
}

/** One space whose graph reaches `targetHash` from `fromHash`, but by no route that provides every one of `required`. */
export interface NoInvariantPathInput {
  readonly spaceId: string;
  readonly graph: MigrationGraph;
  readonly fromHash: string;
  readonly targetHash: string;
  /** The invariants the target requires that the database does not record. */
  readonly required: readonly string[];
  readonly refName?: string | undefined;
}

/** The ids of `input.required` no route provides, and the migrations that provide each id the error is about. */
export function noInvariantPathOf(input: NoInvariantPathInput): NoInvariantPath {
  const { graph, fromHash, targetHash } = input;
  const required = [...new Set(input.required)].sort();
  const afterOrigin = nodesReached(
    fromHash,
    (hash) => graph.forwardChain.get(hash),
    (edge) => edge.to,
  );
  const beforeTarget = nodesReached(
    targetHash,
    (hash) => graph.reverseChain.get(hash),
    (edge) => edge.from,
  );
  const edges = [...graph.forwardChain.values()].flat();
  const providers = (id: string) => edges.filter((edge) => edge.invariants.includes(id));
  const onSomeRoute = (edge: MigrationEdge) =>
    afterOrigin.has(edge.from) && beforeTarget.has(edge.to);
  const missing = required.filter((id) => !providers(id).some(onSomeRoute));
  const named = missing.length > 0 ? missing : required;
  return {
    spaceId: input.spaceId,
    ...ifDefined('refName', input.refName),
    fromHash,
    targetHash,
    required,
    missing,
    providedBy: named.map((invariantId) => ({
      invariantId,
      migrations: [...new Set(providers(invariantId).map((edge) => edge.dirName))].sort(),
    })),
    structuralPath: structuralPathOf(graph, fromHash, targetHash),
  };
}

/** The ids a migration added to the route must provide: those no route provides, or else those the route `db migrate` takes lacks. */
function idsToProvide(path: NoInvariantPath): readonly string[] {
  if (path.missing.length > 0) return path.missing;
  const onRoute = new Set(path.structuralPath.flatMap((edge) => edge.invariants));
  return path.required.filter((id) => !onRoute.has(id));
}

/**
 * `MIGRATION.NO_INVARIANT_PATH` for the application space, which `db migrate`, its dry run and
 * `migration status` report alike. Its advice adds a migration on the route; `apply` is the
 * `db migrate` that then runs it, and `emittedHash` the contract `migration new` writes to.
 */
export function noInvariantPathError(
  input: NoInvariantPathInput & {
    readonly emittedHash: string | undefined;
    readonly apply: string;
    readonly invocation: CliInvocation | undefined;
  },
): MigrationToolsError {
  const path = noInvariantPathOf(input);
  const invariants = idsToProvide(path);
  const selfMigration = selfDataMigrationText(input.invocation, {
    target: input.refName === undefined ? `"${input.targetHash}"` : `\`${input.refName}\``,
    invariants,
    newMigration: newMigrationAt(
      { graph: input.graph, ...ifDefined('emittedHash', input.emittedHash) },
      input.targetHash,
    ),
    apply: input.apply,
  });
  const fix =
    input.fromHash === input.targetHash
      ? `The database is already at the target's contract, so the migration goes from that contract to itself. ${selfMigration}`
      : `Add a migration on a route from the database's contract to the target that runs ${transformsText(invariants)}. A migration from the target's contract to itself is on every such route. ${selfMigration}`;
  return errorNoInvariantPath(path, { fix });
}
