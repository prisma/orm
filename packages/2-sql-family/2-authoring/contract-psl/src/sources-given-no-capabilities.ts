import type { CapabilityMixin, ContractConfig } from '@internal/config/config-types';
import type { RequiredCapabilities } from '@internal/sql-contract/capability-providers';
import type { MissingRequiredCapabilities } from './required-capabilities-of-schema';

/**
 * Builds the contract config again, as its author would with `requiredCapabilities` set to the given list.
 *
 * @deprecated Prisma 9.0 removes it.
 */
export type RebuildWithRequiredCapabilities = (
  requiredCapabilities: RequiredCapabilities,
) => ContractConfig;

/**
 * What a target's config gives a Prisma schema source it builds again: its rule for a missing list and the mixins it supplies.
 *
 * @deprecated Prisma 9.0 removes it.
 */
export interface TargetCapabilityOptions {
  readonly missingRequiredCapabilities: MissingRequiredCapabilities;
  readonly capabilityMixins: readonly CapabilityMixin[];
}

/**
 * Builds a Prisma schema's contract config again with a target's rule for a missing list and its mixins, so that the schema's `capabilities` block still decides the list.
 *
 * @deprecated Prisma 9.0 removes it.
 */
export type RebuildWithTargetCapabilities = (options: TargetCapabilityOptions) => ContractConfig;

/**
 * How a source given no list is built again: a Prisma 8 schema with the target's options (`schema`), or a Prisma 7 schema, which has no block, with a list (`list`).
 *
 * @deprecated Prisma 9.0 removes it.
 */
export type SourceRebuild =
  | { readonly kind: 'schema'; readonly rebuild: RebuildWithTargetCapabilities }
  | { readonly kind: 'list'; readonly rebuild: RebuildWithRequiredCapabilities };

const sourcesGivenNoCapabilitiesKey = Symbol.for(
  'prisma.orm.sql.contractSourcesGivenNoCapabilitiesRebuild',
);

/** Kept on `globalThis`, as `validateContractOnce` keeps its record, so that two copies of this package in one process, such as the one that builds the source and the one a target's config reads it with, share it. Prisma 9.0 removes it. */
function sourcesGivenNoCapabilities(): WeakMap<object, SourceRebuild> {
  const existing: unknown = Reflect.get(globalThis, sourcesGivenNoCapabilitiesKey);
  if (existing instanceof WeakMap) return existing;
  const created = new WeakMap<object, SourceRebuild>();
  Object.defineProperty(globalThis, sourcesGivenNoCapabilitiesKey, { value: created });
  return created;
}

/**
 * Records that `source` was built with no `requiredCapabilities` option, with `rebuild`, so that a target's config can build it again with its own options. Kept for configs written before the required list existed.
 *
 * @deprecated Prisma 9.0 removes it.
 */
export function recordSourceGivenNoCapabilities(source: object, rebuild: SourceRebuild): void {
  sourcesGivenNoCapabilities().set(source, rebuild);
}

/**
 * How to build `source` again, when `prismaContract` or `prisma7Contract` built it with no `requiredCapabilities` option; otherwise `undefined`. Kept for configs written before the required list existed.
 *
 * @deprecated Prisma 9.0 removes it.
 */
export function rebuildOfSourceGivenNoCapabilities(source: object): SourceRebuild | undefined {
  return sourcesGivenNoCapabilities().get(source);
}
