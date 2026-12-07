import { postgresDriverCapabilities } from '@internal/driver-postgres/capabilities';
import { postgresCapabilitiesByVersion } from '@internal/target-postgres/server-version';
import { defaultRequiredCapabilityLists } from './default-required-capability-lists';

/** The capabilities PostgreSQL 15 provides, as keys for `requiredCapabilities`. */
export const postgres15 = postgresCapabilitiesByVersion[15];
/** The capabilities PostgreSQL 16 provides, as keys for `requiredCapabilities`. */
export const postgres16 = postgresCapabilitiesByVersion[16];
/** The capabilities PostgreSQL 17 provides, as keys for `requiredCapabilities`. */
export const postgres17 = postgresCapabilitiesByVersion[17];
/** The capabilities PostgreSQL 18 provides, as keys for `requiredCapabilities`. */
export const postgres18 = postgresCapabilitiesByVersion[18];
/** The capabilities the connection of the PostgreSQL driver provides, as keys for `requiredCapabilities`. */
export const postgresDriver = postgresDriverCapabilities;

/** Prisma 8.0 removes it. */
const providedCapabilityLists = {
  postgres15,
  postgres16,
  postgres17,
  postgres18,
  postgresDriver,
} as const;

/**
 * What a contract that lists no required capabilities requires: the newest PostgreSQL version's list and the driver's, as `init` writes them. A stopgap for contracts written before the list existed: `prisma contract emit` warns where it is used, and Prisma 8.0 removes it and requires the list.
 */
export type DefaultRequiredCapabilities =
  (typeof providedCapabilityLists)[(typeof defaultRequiredCapabilityLists)[number]];

/** The capabilities of `DefaultRequiredCapabilities`, as one list. Prisma 8.0 removes it. */
export const defaultRequiredCapabilities: readonly DefaultRequiredCapabilities[number][] =
  Object.freeze(defaultRequiredCapabilityLists.flatMap((list) => providedCapabilityLists[list]));

const contractsWithDefaultKey = Symbol.for(
  'prisma.orm.postgres.contractsWithDefaultRequiredCapabilities',
);

/** Kept on `globalThis`, as `validateContractOnce` keeps its record, so that two copies of this package in one process, such as the workspace's and an installed one, share it. Prisma 8.0 removes it. */
function contractsWithDefault(): WeakSet<object> {
  const existing: unknown = Reflect.get(globalThis, contractsWithDefaultKey);
  if (existing instanceof WeakSet) return existing;
  const created = new WeakSet<object>();
  Object.defineProperty(globalThis, contractsWithDefaultKey, { value: created });
  return created;
}

/** Records that `contract` was built with `defaultRequiredCapabilities`, so that emitting it warns. Prisma 8.0 removes it. */
export function recordDefaultRequiredCapabilities(contract: object): void {
  contractsWithDefault().add(contract);
}

/** Whether `contract` was built with `defaultRequiredCapabilities`, because its source listed none. Prisma 8.0 removes it. */
export function hasDefaultRequiredCapabilities(contract: unknown): boolean {
  return typeof contract === 'object' && contract !== null && contractsWithDefault().has(contract);
}
