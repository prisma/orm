import type { Contract } from '@internal/contract/types';
import type { AggregateContractSpace } from '@internal/migration-tools/aggregate-loading';
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import { MigrationToolsError } from '@internal/migration-tools/errors';
import type { MigrationGraph } from '@internal/migration-tools/graph';
import { assertHashIsGraphNode, isGraphNode } from '@internal/migration-tools/migration-graph';
import type { ContractRef, MigrationDirResolution } from '@internal/migration-tools/ref-resolution';
import {
  EMPTY_CONTRACT_REF,
  isReservedContractRef,
  parseContractRef,
} from '@internal/migration-tools/ref-resolution';
import type { NamedRef } from '@internal/migration-tools/refs';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import { notOk, ok, type Result } from '@internal/utils/result';
import type { FutureCase, NonExhaustive } from '@internal/utils/types';
import {
  CliStructuredError,
  errorContractNotInGraph,
  errorPlanOriginUnknown,
  errorSnapshotMissing,
  mapRefResolutionError,
  type OriginRerun,
} from '../../utils/cli-errors';
import {
  RECORDED_CONTRACT_REF_FORMS,
  RECORDED_OR_EMPTY_CONTRACT_REF_FORMS,
  reservedContractRefRefusal,
} from '../../utils/contract-ref-forms';
import { chooseAction } from '../../utils/next-actions';
import { type CliInvocation, cliCommand } from '../../utils/printed-command';
import { mapContractAtError } from './contract-at-errors';
import { type PlanSpace, refsInGraph } from './plan-arguments';

const FULL_HASH_PATTERN = /^([0-9a-f]{64}|empty)$/;

export function looksLikeFullHash(input: string): boolean {
  return FULL_HASH_PATTERN.test(input);
}

/**
 * Set when the origin was derived from the `db` ref by default (no `--from`)
 * and that node already has outgoing edges. Planning from it forks the
 * graph, so the caller must surface it to the user.
 */
export interface DefaultOriginForks {
  readonly refName: string;
  readonly refHash: string;
  readonly outgoingTo: readonly string[];
}

export type FromResolution = NonExhaustive<
  | { kind: 'greenfield'; fromHash: null; fromContract: null; defaulted: boolean }
  | {
      kind: 'graph-node';
      fromHash: string;
      fromContract: Contract;
      defaultOriginForks?: DefaultOriginForks;
    }
  | {
      kind: 'ref';
      fromHash: string;
      fromContract: Contract;
      defaultOriginForks?: DefaultOriginForks;
    }
  | { kind: 'auto-baseline'; fromHash: string; fromContract: Contract },
  'kind'
>;

export interface ResolveFromForPlanInput {
  readonly optionsFrom?: string | undefined;
  readonly space: AggregateContractSpace;
  /** What a path to a migration directory is resolved against. */
  readonly migrationDirResolution: MigrationDirResolution;
  /** Where `migration plan` ran and the `--config` it was given, which the commands its errors print repeat. */
  readonly invocation?: CliInvocation;
  /** The `--to` of the command, which only a rerun of it repeats. */
  readonly rerunTo?: string | undefined;
  /** The `--name` of the command, as written. */
  readonly rerunName?: string | undefined;
  /** The flags of the command other than `--from` and `--to`, which the commands its errors print repeat. */
  readonly rerunFlags?: readonly string[];
}

function planRerun(input: ResolveFromForPlanInput): OriginRerun {
  return {
    command: 'migration plan',
    to: input.rerunTo,
    name: input.rerunName,
    flags: input.rerunFlags ?? [],
  };
}

function graphIsEmpty(space: AggregateContractSpace): boolean {
  return space.packages.length === 0;
}

/** The contracts migrations from `hash` lead to; a data-only migration, which ends where it starts, leads nowhere. */
function outgoingDestinations(graph: MigrationGraph, hash: string): readonly string[] {
  const leaving = (graph.forwardChain.get(hash) ?? []).filter((edge) => edge.to !== hash);
  return [...new Set(leaving.map((edge) => edge.to))].sort();
}

export function assertFromIsGraphNode(
  fromHash: string,
  refName: string | undefined,
  space: PlanSpace,
  invocation?: CliInvocation,
  rerun?: OriginRerun,
): void {
  try {
    assertHashIsGraphNode(fromHash, space.graph);
  } catch (error) {
    if (MigrationToolsError.is(error) && error.code === 'MIGRATION.HASH_NOT_IN_GRAPH') {
      throw errorContractNotInGraph(fromHash, refName, space, { cause: error, invocation, rerun });
    }
    throw error;
  }
}

/** The space as advice reads it: its migration graph, its refs, and the emitted contract's hash. */
export function planSpaceOf(space: AggregateContractSpace): PlanSpace {
  return {
    graph: space.graph(),
    refs: space.refs,
    emittedHash: space.contract().storage.storageHash,
  };
}

export type DefaultOriginHash =
  | { kind: 'greenfield'; fromHash: null }
  | { kind: 'ref'; refName: 'db'; fromHash: string }
  | { kind: 'ref-needs-baseline'; refName: 'db'; fromHash: string };

/**
 * The origin a command uses when `--from` is omitted, as a hash only. An empty
 * graph with no `db` ref plans from the empty database. An empty graph with a
 * `db` ref is `ref-needs-baseline`: the ref names a real contract that is not
 * a graph node yet (`migration plan` handles this by writing a baseline first).
 * Otherwise the `db` ref must exist and point at a graph node. `migration
 * plan` materialises the contract on top of this; `migration new` needs only
 * the hash.
 */
export function resolveDefaultOriginHash(
  space: AggregateContractSpace,
  invocation?: CliInvocation,
  rerun?: OriginRerun,
): Result<DefaultOriginHash, CliStructuredError> {
  const refs = space.refs;
  const dbRef = refs['db'];
  if (graphIsEmpty(space)) {
    return ok(
      dbRef
        ? { kind: 'ref-needs-baseline', refName: 'db', fromHash: dbRef.hash }
        : { kind: 'greenfield', fromHash: null },
    );
  }
  const graph = space.graph();
  if (!dbRef) {
    return notOk(errorPlanOriginUnknown(refsInGraph({ graph, refs }), { graph, refs }, invocation));
  }
  try {
    assertFromIsGraphNode(dbRef.hash, 'db', planSpaceOf(space), invocation, rerun);
  } catch (error) {
    if (CliStructuredError.is(error)) {
      return notOk(error);
    }
    throw error;
  }
  return ok({ kind: 'ref', refName: 'db', fromHash: dbRef.hash });
}

type RefContractResolution =
  | { kind: 'ref'; hash: string; contract: Contract }
  | { kind: 'graph-node'; hash: string; contract: Contract };

async function resolveContractRef(
  parsed: ContractRef,
  space: AggregateContractSpace,
  options: {
    readonly explicitLabel?: string;
    readonly artifactRole?: 'from' | 'to';
    readonly invocation: CliInvocation | undefined;
  },
): Promise<Result<RefContractResolution, CliStructuredError>> {
  const { hash, provenance } = parsed;
  const refName = provenance.kind === 'ref' ? provenance.refName : undefined;

  try {
    const at = await space.contractAt(hash, refName !== undefined ? { refName } : undefined);

    switch (at.provenance) {
      case 'ref':
        return ok({ kind: 'ref', hash: at.hash, contract: at.contract });
      case 'graph-node':
        return ok({ kind: 'graph-node', hash: at.hash, contract: at.contract });
      default: {
        const later: FutureCase = at.provenance;
        throw new InvariantError(`A contract was found by a lookup of the kind "${later}".`);
      }
    }
  } catch (error) {
    return mapContractAtError(error, {
      ...ifDefined('artifactRole', options.artifactRole),
      ...ifDefined('invocation', options.invocation),
      ...(space.headRef?.hash === hash
        ? {
            atHeadOf: {
              spaceId: space.spaceId,
              reachedByMigration: space.packages.some((pkg) => pkg.metadata.to === hash),
            },
          }
        : {}),
    });
  }
}

async function resolveFromPolicy(
  parsed: ContractRef,
  input: ResolveFromForPlanInput,
  explicitFromLabel?: string,
): Promise<Result<FromResolution, CliStructuredError>> {
  const resolution = await resolveContractRef(parsed, input.space, {
    ...(explicitFromLabel !== undefined ? { explicitLabel: explicitFromLabel } : {}),
    artifactRole: 'from',
    invocation: input.invocation,
  });
  if (!resolution.ok) {
    return resolution;
  }

  if (resolution.value.kind === 'graph-node') {
    return ok({
      kind: 'graph-node',
      fromHash: resolution.value.hash,
      fromContract: resolution.value.contract,
    });
  }

  const { hash, contract } = resolution.value;
  if (graphIsEmpty(input.space)) {
    return ok({
      kind: 'auto-baseline',
      fromHash: hash,
      fromContract: contract,
    });
  }

  try {
    assertFromIsGraphNode(
      hash,
      parsed.provenance.kind === 'ref' ? parsed.provenance.refName : undefined,
      planSpaceOf(input.space),
      input.invocation,
      planRerun(input),
    );
  } catch (error) {
    if (CliStructuredError.is(error)) {
      return notOk(error);
    }
    throw error;
  }
  return ok({
    kind: 'ref',
    fromHash: hash,
    fromContract: contract,
  });
}

/** Where an explicit `--from` starts: the empty contract, or a contract a migration records. */
export type ExplicitOrigin =
  | { readonly kind: 'empty' }
  | { readonly kind: 'contract'; readonly ref: ContractRef };

/**
 * The `--from` of `migration plan` and `migration new`: refuses `@contract` and `@db`, reads the
 * reference, and refuses a contract no migration records through `notInGraph`. On a graph with no
 * migrations, a contract outside it is the caller's to judge.
 */
export function resolveExplicitOrigin(
  input: string,
  args: {
    readonly space: AggregateContractSpace;
    readonly migrationDirResolution: MigrationDirResolution;
    readonly invocation: CliInvocation | undefined;
    readonly notInGraph: (hash: string, refName: string | undefined) => CliStructuredError;
  },
): Result<ExplicitOrigin, CliStructuredError> {
  if (isReservedContractRef(input) && input !== EMPTY_CONTRACT_REF) {
    return notOk(
      mapRefResolutionError(
        reservedContractRefRefusal({
          input,
          argument: '--from',
          accepted: 'a contract recorded in the migrations directory',
          forms: RECORDED_OR_EMPTY_CONTRACT_REF_FORMS,
          nextActions: [
            chooseAction(
              `Name a contract recorded in the migrations directory, or ${EMPTY_CONTRACT_REF} to start from an empty database; \`${cliCommand(args.invocation, 'migration list')}\` shows the migrations.`,
            ),
          ],
        }),
      ),
    );
  }
  if (input === EMPTY_CONTRACT_HASH) {
    return ok({ kind: 'empty' });
  }
  const graph = args.space.graph();
  const parsed = parseContractRef(input, {
    graph,
    refs: args.space.refs,
    migrationDirResolution: args.migrationDirResolution,
  });
  if (!parsed.ok) {
    return notOk(
      looksLikeFullHash(input)
        ? args.notInGraph(input, undefined)
        : mapRefResolutionError(parsed.failure),
    );
  }
  if (parsed.value.hash === EMPTY_CONTRACT_HASH) {
    return ok({ kind: 'empty' });
  }
  if (!graphIsEmpty(args.space) && !isGraphNode(parsed.value.hash, graph)) {
    const { provenance } = parsed.value;
    return notOk(
      args.notInGraph(
        parsed.value.hash,
        provenance.kind === 'ref' ? provenance.refName : undefined,
      ),
    );
  }
  return ok({ kind: 'contract', ref: parsed.value });
}

export async function resolveFromForPlan(
  input: ResolveFromForPlanInput,
): Promise<Result<FromResolution, CliStructuredError>> {
  const { optionsFrom, space } = input;
  const graph = space.graph();
  const refs = space.refs;

  if (optionsFrom === undefined) {
    const dbRef = refs['db'];
    if (!dbRef) {
      if (graphIsEmpty(space)) {
        return ok({ kind: 'greenfield', fromHash: null, fromContract: null, defaulted: true });
      }
      return notOk(
        errorPlanOriginUnknown(refsInGraph({ graph, refs }), { graph, refs }, input.invocation),
      );
    }
    const resolved = await resolveFromPolicy(
      { hash: dbRef.hash, provenance: { kind: 'ref', refName: 'db' } },
      input,
    );
    if (!resolved.ok) {
      return resolved;
    }
    const value = resolved.value;
    if (value.kind === 'ref' || value.kind === 'graph-node') {
      const outgoingTo = outgoingDestinations(graph, value.fromHash);
      if (outgoingTo.length > 0) {
        return ok({
          ...value,
          defaultOriginForks: { refName: 'db', refHash: value.fromHash, outgoingTo },
        });
      }
    }
    return resolved;
  }

  const origin = resolveExplicitOrigin(optionsFrom, {
    space,
    migrationDirResolution: input.migrationDirResolution,
    invocation: input.invocation,
    notInGraph: (hash, refName) =>
      graphIsEmpty(space)
        ? errorSnapshotMissing(hash, { viaRef: false, invocation: input.invocation })
        : errorContractNotInGraph(hash, refName, planSpaceOf(space), {
            invocation: input.invocation,
            rerun: planRerun(input),
          }),
  });
  if (!origin.ok) {
    return origin;
  }
  if (origin.value.kind === 'empty') {
    return ok({ kind: 'greenfield', fromHash: null, fromContract: null, defaulted: false });
  }
  return resolveFromPolicy(origin.value.ref, input, optionsFrom);
}

export interface ResolveToForPlanInput {
  readonly space: AggregateContractSpace;
  /** What a path to a migration directory is resolved against. */
  readonly migrationDirResolution: MigrationDirResolution;
  /** Where `migration plan` ran and the `--config` it was given, which the commands its errors print repeat. */
  readonly invocation?: CliInvocation;
}

export interface ResolvedContractRef {
  readonly hash: string;
  readonly contract: Contract;
  /** The ref `--to` named, with the policies it declares; `undefined` when `--to` named no ref. */
  readonly ref: NamedRef | undefined;
}

export async function resolveToForPlan(
  optionsTo: string,
  input: ResolveToForPlanInput,
): Promise<Result<ResolvedContractRef, CliStructuredError>> {
  const { space } = input;
  const graph = space.graph();
  const refs = space.refs;

  if (isReservedContractRef(optionsTo) && optionsTo !== EMPTY_CONTRACT_REF) {
    return notOk(
      mapRefResolutionError(
        reservedContractRefRefusal({
          input: optionsTo,
          argument: '--to',
          accepted: 'a contract recorded in the migrations directory',
          forms: RECORDED_CONTRACT_REF_FORMS,
          nextActions: [
            chooseAction(
              'Name a contract recorded in the migrations directory, or omit --to to plan to the emitted contract.',
            ),
          ],
        }),
      ),
    );
  }

  const refResult = parseContractRef(optionsTo, {
    graph,
    refs,
    migrationDirResolution: input.migrationDirResolution,
  });
  if (!refResult.ok) {
    return notOk(mapRefResolutionError(refResult.failure));
  }

  if (
    refResult.value.provenance.kind === 'reserved-empty' ||
    refResult.value.hash === EMPTY_CONTRACT_HASH
  ) {
    return notOk(
      mapRefResolutionError({
        kind: 'wrong-grammar',
        input: optionsTo,
        expectedGrammar: 'contract',
        message:
          'The empty contract is only valid as an origin (`--from @empty`); planning a migration to the empty contract is not supported through this shortcut',
        nextActions: [
          chooseAction(
            'Pass `--to` a contract hash, ref name, or migration directory name or path. To plan starting from an empty database, use `--from @empty`.',
          ),
        ],
      }),
    );
  }

  const resolution = await resolveContractRef(refResult.value, space, {
    explicitLabel: optionsTo,
    artifactRole: 'to',
    invocation: input.invocation,
  });
  if (!resolution.ok) {
    return resolution;
  }

  const { hash, contract } = resolution.value;
  const { provenance } = refResult.value;
  const entry = provenance.kind === 'ref' ? refs[provenance.refName] : undefined;
  return ok({
    hash,
    contract,
    ref:
      provenance.kind === 'ref' && entry !== undefined
        ? { name: provenance.refName, ...entry }
        : undefined,
  });
}
