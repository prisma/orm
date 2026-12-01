import type {
  MigrationAccessChange,
  MigrationPackage,
  MigrationPlan,
  MigrationPlanOperation,
} from '@internal/framework-components/control';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import {
  isStructuredError,
  type StructuredError,
  structuredError,
} from '@internal/utils/structured-error';
import type { NonExhaustive } from '@internal/utils/types';
import { EMPTY_CONTRACT_HASH } from '../../constants';
import { findPathWithDecision } from '../../migration-graph';
import type { MigrationOps } from '../../package';
import { requireHeadRef } from '../aggregate';
import type { AggregateMigrationEdgeRef, PerSpacePlan } from '../planner-types';
import type { ContractSignatureRecordLike } from '../signature-types';
import type { AggregateContractSpace } from '../types';

/**
 * Outcome variants for resolving a contract space's recorded migration
 * path. Mirrors
 * {@link import('../../compute-extension-space-apply-path').ExtensionSpaceApplyPathOutcome}
 * but operates against the contract space's lazily-reconstructed `graph()`
 * instead of re-reading from disk. The aggregate planner converts
 * these into {@link import('../planner-types').PlannerError}
 * variants.
 */
export type ResolveRecordedPathOutcome = NonExhaustive<
  | { readonly kind: 'ok'; readonly result: PerSpacePlan }
  | { readonly kind: 'unreachable' }
  | { readonly kind: 'unsatisfiable'; readonly missing: readonly string[] },
  'kind'
>;

/** What a path is resolved over: a space's migration packages, held in memory or read from disk, with its head ref, graph and contract. */
export interface ContractSpaceWithGraph
  extends Pick<AggregateContractSpace, 'spaceId' | 'headRef' | 'graph' | 'contract'> {
  readonly packages: readonly MigrationPackage[];
}

export interface ResolveRecordedPathInputs {
  readonly aggregateTargetId: string;
  readonly space: ContractSpaceWithGraph;
  readonly currentSignature: ContractSignatureRecordLike | null;
  /**
   * Optional ref name to decorate the resulting `PathDecision`. Used by
   * `migrate` to surface the user-supplied `--to <name>` in
   * structured-progress events and invariant-path error envelopes. The
   * strategy itself does not interpret it.
   */
  readonly refName?: string;
  /** The name the database knows the object an operation acts on by; names what a drop loses. */
  readonly storageNameOf: (operation: MigrationPlanOperation) => string;
  /** The operations of one migration that change who can read or write data, by position in that migration. */
  readonly accessChangesOf: (
    operations: readonly MigrationPlanOperation[],
  ) => readonly MigrationAccessChange[];
}

/** A refusal to read an operation that does not say which migration it is in, with that migration and space added. */
function namingTheMigration(
  error: StructuredError,
  dirName: string,
  spaceId: string,
): StructuredError {
  return structuredError(error.code, error.message, {
    why: `In migration "${dirName}" of space "${spaceId}": ${error.why ?? error.message}`,
    ...ifDefined('fix', error.fix),
    ...ifDefined('nextActions', error.nextActions),
    ...ifDefined('docsUrl', error.docsUrl),
    meta: { ...error.meta, migration: dirName, space: spaceId },
    cause: error,
  });
}

/** The access changes of one migration's operations; a family that refuses an operation names its position in the migration, and this names the migration. */
function accessChangesOfMigration(
  input: Pick<ResolveRecordedPathInputs, 'accessChangesOf'>,
  pkg: MigrationPackage,
  spaceId: string,
): readonly MigrationAccessChange[] {
  try {
    return input.accessChangesOf(pkg.ops);
  } catch (error) {
    if (
      isStructuredError(error) &&
      error.code === 'MIGRATION.INVALID_OPERATION_ENTRY' &&
      error.meta?.['migration'] === undefined
    ) {
      throw namingTheMigration(error, pkg.dirName, spaceId);
    }
    throw error;
  }
}

/**
 * Resolve a contract space's hydrated migration graph to the path from the
 * live signature to `space.headRef.hash`, covering every required invariant.
 *
 * Pure synchronous function — no I/O. The aggregate's loader has
 * already integrity-checked every package and reconstructed the graph;
 * this resolves the path by looking up ops by `migrationHash` and
 * assembles a `MigrationPlan` with `targetId` set from the aggregate (no
 * placeholder cast).
 *
 * Required invariants are computed as `headRef.invariants \ signature.invariants`
 * — the signature already declares some invariants satisfied; the path
 * only needs to provide the remainder. Mirrors today's
 * `computeExtensionSpaceApplyPath` semantics.
 */
export function resolveRecordedPath(input: ResolveRecordedPathInputs): ResolveRecordedPathOutcome {
  const { aggregateTargetId, space, currentSignature, refName } = input;
  const headRef = requireHeadRef(space);
  const graph = space.graph();
  const packagesByMigrationHash = new Map<string, MigrationPackage>(
    space.packages.map((pkg) => [pkg.metadata.migrationHash, pkg]),
  );

  const fromHash = currentSignature?.storageHash ?? EMPTY_CONTRACT_HASH;
  const signatureInvariants = new Set(currentSignature?.invariants ?? []);
  const required = new Set(headRef.invariants.filter((id) => !signatureInvariants.has(id)));

  const outcome = findPathWithDecision(graph, fromHash, headRef.hash, {
    required,
    ...(refName !== undefined ? { refName } : {}),
  });

  if (outcome.kind === 'unreachable') {
    return { kind: 'unreachable' };
  }
  if (outcome.kind === 'unsatisfiable') {
    return { kind: 'unsatisfiable', missing: outcome.missing };
  }

  const pathOps: MigrationOps[number][] = [];
  const accessChanges: MigrationAccessChange[] = [];
  const providedInvariantsSet = new Set<string>();
  const edgeRefs: AggregateMigrationEdgeRef[] = [];
  for (const edge of outcome.decision.selectedPath) {
    const pkg = packagesByMigrationHash.get(edge.migrationHash);
    if (!pkg) {
      throw new InvariantError(
        `Migration package missing for edge ${edge.migrationHash} in space "${space.spaceId}". The hydrated migration graph and packagesByMigrationHash map are out of sync — this should be unreachable; report.`,
      );
    }
    for (const change of accessChangesOfMigration(input, pkg, space.spaceId)) {
      accessChanges.push({ ...change, operationIndex: pathOps.length + change.operationIndex });
    }
    for (const op of pkg.ops) pathOps.push(op);
    for (const invariant of pkg.metadata.providedInvariants) providedInvariantsSet.add(invariant);
    edgeRefs.push({
      migrationHash: edge.migrationHash,
      dirName: edge.dirName,
      from: edge.from,
      to: edge.to,
      operationCount: pkg.ops.length,
      ...(pkg.endContractJson !== undefined
        ? { destinationContractJson: pkg.endContractJson }
        : {}),
    });
  }

  const plan: MigrationPlan = {
    targetId: aggregateTargetId,
    spaceId: space.spaceId,
    origin: currentSignature === null ? null : { storageHash: currentSignature.storageHash },
    destination: { storageHash: headRef.hash },
    operations: pathOps,
    providedInvariants: [...providedInvariantsSet].sort(),
  };

  return {
    kind: 'ok',
    result: {
      plan,
      displayOps: pathOps,
      destinationContract: space.contract(),
      strategy: 'resolve-recorded-path',
      appliedStatements: [],
      dataLoss: pathOps.flatMap((operation, operationIndex) =>
        operation.operationClass === 'destructive'
          ? [
              {
                operationIndex,
                subject: { kind: 'storage' as const, name: input.storageNameOf(operation) },
                label: operation.label,
              },
            ]
          : [],
      ),
      accessChanges,
      temporaryValues: [],
      migrationEdges: edgeRefs,
      pathDecision: outcome.decision,
    },
  };
}
