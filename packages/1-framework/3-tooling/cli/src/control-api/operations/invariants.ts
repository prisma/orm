/**
 * Invariant refusals shared by migrate and migration status: unknown ref invariants and unsatisfiable invariant paths.
 */

import { errorUnknownInvariant } from '@internal/migration-tools/errors';
import type { MigrationGraph } from '@internal/migration-tools/graph';
import { findPathWithDecision } from '@internal/migration-tools/migration-graph';
import { ifDefined } from '@internal/utils/defined';
import type { CliStructuredError } from '../../utils/cli-errors';
import { collectDeclaredInvariants } from '../../utils/command-helpers';
import type { CliInvocation } from '../../utils/printed-command';
import { errorAppSpaceNoInvariantPath } from './no-invariant-path';

/** Refuses ref invariants neither declared on any graph edge nor present on the live signature. */
export function refuseUnknownInvariants(args: {
  readonly graph: MigrationGraph;
  readonly signatureInvariants: readonly string[];
  readonly refInvariants: readonly string[];
  readonly refName: string;
}): CliStructuredError | null {
  const declared = collectDeclaredInvariants(args.graph);
  const known = new Set<string>(declared);
  for (const id of args.signatureInvariants) known.add(id);
  const unknown = args.refInvariants.filter((id) => !known.has(id));
  if (unknown.length === 0) {
    return null;
  }
  return errorUnknownInvariant({
    refName: args.refName,
    unknown,
    declared: [...declared].sort(),
  });
}

/** Refuses a target whose `required` invariants, those the signature does not record, no route from originHash provides, as `db migrate` would. */
export function refuseMissingInvariantPath(args: {
  readonly spaceId: string;
  readonly graph: MigrationGraph;
  readonly originHash: string;
  readonly targetHash: string;
  readonly required: readonly string[];
  readonly refName?: string;
  readonly emittedHash: string | undefined;
  /** The `db migrate` that runs a migration added on the route. */
  readonly apply: string;
  readonly invocation: CliInvocation | undefined;
}): CliStructuredError | null {
  const outcome = findPathWithDecision(args.graph, args.originHash, args.targetHash, {
    ...ifDefined('refName', args.refName),
    required: new Set(args.required),
  });
  if (outcome.kind !== 'unsatisfiable') {
    return null;
  }
  return errorAppSpaceNoInvariantPath({
    spaceId: args.spaceId,
    graph: args.graph,
    fromHash: args.originHash,
    targetHash: args.targetHash,
    required: args.required,
    refName: args.refName,
    unsatisfied: outcome,
    emittedHash: args.emittedHash,
    apply: args.apply,
    invocation: args.invocation,
  });
}
