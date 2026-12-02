import type { ContractConfig } from '@internal/config/config-types';
import type { RequiredCapabilities } from '@internal/sql-contract/capability-providers';

/** Builds the contract config again, as its author would with `requiredCapabilities` set to the given list. Prisma 8.0 removes it. */
export type RebuildWithRequiredCapabilities = (
  requiredCapabilities: RequiredCapabilities,
) => ContractConfig;

const sourcesGivenNoCapabilitiesKey = Symbol.for(
  'prisma.orm.sql.contractSourcesGivenNoCapabilitiesRebuild',
);

/** Kept on `globalThis`, as `validateContractOnce` keeps its record, so that two copies of this package in one process, such as the one that builds the source and the one a target's config reads it with, share it. Prisma 8.0 removes it. */
function sourcesGivenNoCapabilities(): WeakMap<object, RebuildWithRequiredCapabilities> {
  const existing: unknown = Reflect.get(globalThis, sourcesGivenNoCapabilitiesKey);
  if (existing instanceof WeakMap) return existing;
  const created = new WeakMap<object, RebuildWithRequiredCapabilities>();
  Object.defineProperty(globalThis, sourcesGivenNoCapabilitiesKey, { value: created });
  return created;
}

/** Records that `source` was built with no `requiredCapabilities` option, with `rebuild`, which builds it again with a list, so that a target's config can give it a default. A stopgap for configs written before the required list existed: Prisma 8.0 removes it. */
export function recordSourceGivenNoCapabilities(
  source: object,
  rebuild: RebuildWithRequiredCapabilities,
): void {
  sourcesGivenNoCapabilities().set(source, rebuild);
}

/** How to build `source` again with a list, when `prismaContract` or `prisma7Contract` built it with no `requiredCapabilities` option; otherwise `undefined`. A stopgap for configs written before the required list existed: Prisma 8.0 removes it. */
export function rebuildOfSourceGivenNoCapabilities(
  source: object,
): RebuildWithRequiredCapabilities | undefined {
  return sourcesGivenNoCapabilities().get(source);
}
