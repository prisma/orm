import type { Contract } from '@internal/contract/types';
import { capabilityKeysDeclaredBy } from '@internal/framework-components/components';
import { capabilityUnavailableMessage } from '@internal/sql-contract/capability-messages';
import type {
  CapabilityKeysIn,
  ConnectionCapabilityKey,
  HasCapabilities,
} from '@internal/sql-contract/capability-providers';
import { CONNECTION } from '@internal/sql-contract/capability-providers';
import { capabilityKeysProvidedBy, capabilityKeysText } from '@internal/sql-contract/family-wiring';
import type { SqlStorage } from '@internal/sql-contract/types';
import { structuredError } from '@internal/utils/structured-error';
import { runtimeLog } from './console-log';
import type { RuntimeExecutionOptions } from './sql-runtime';

/*
 * A contract names each capability by who is expected to provide it: `db.` for the database, and `conn.` for the connection, which the adapter and the driver provide. Extensions provide none. The run-time function and the types below check only the connection's.
 */

interface ConnectionProviders {
  readonly adapter: { readonly id: string; readonly capabilities?: readonly string[] | undefined };
  readonly driver: {
    readonly id?: string;
    readonly familyId?: string;
    readonly targetId?: string;
    readonly capabilities?: readonly string[] | undefined;
  };
}

/** A descriptor has an id; a driver instance does not, so it is named by its family and target, and has no id to report. */
function driverDeclaring(
  driver: ConnectionProviders['driver'],
): Parameters<typeof capabilityKeysDeclaredBy>[0] {
  const { capabilities } = driver;
  if (driver.id !== undefined) return { id: driver.id, capabilities };
  const name =
    driver.familyId === undefined || driver.targetId === undefined
      ? 'driver'
      : `${driver.familyId} ${driver.targetId} driver`;
  return { name, capabilities };
}

function connectionProvides(providers: ConnectionProviders): ReadonlySet<string> {
  return new Set([
    ...capabilityKeysDeclaredBy(providers.adapter),
    ...capabilityKeysDeclaredBy(driverDeclaring(providers.driver)),
  ]);
}

/** The connection capabilities `contract` requires, as `conn.flag`, that neither the adapter nor the driver provides. */
export function capabilitiesNotProvided(
  contract: Contract<SqlStorage>,
  providers: ConnectionProviders,
): readonly string[] {
  const provided = connectionProvides(providers);
  return capabilityKeysProvidedBy(contract.requiredCapabilities, CONNECTION).filter(
    (key) => !provided.has(key),
  );
}

/** The connection capabilities the adapter or the driver provides, sorted, that `contract` does not require. */
export function capabilitiesNotRequired(
  contract: Contract<SqlStorage>,
  providers: ConnectionProviders,
): readonly string[] {
  const required = new Set(contract.requiredCapabilities);
  return capabilityKeysProvidedBy([...connectionProvides(providers)], CONNECTION)
    .filter((key) => !required.has(key))
    .sort();
}

function notProvidedByTheConnectionMessage(missing: readonly string[]): string {
  const [it, provides] = missing.length === 1 ? ['it', 'provides it'] : ['them', 'provides them'];
  return `Your contract requires ${capabilityKeysText(missing)}, which this client's connection does not provide. Remove ${it} from your contract's required capabilities, or connect with a driver that ${provides}.`;
}

function notRequiredByTheContractMessage(notRequired: readonly string[]): string {
  const it = notRequired.length === 1 ? 'it' : 'them';
  return `This client's connection provides ${capabilityKeysText(notRequired)}, which your contract declares no dependency on, so the features that need ${it} are unavailable. To enable them, add ${it} to your contract's required capabilities.`;
}

const warnedOf = new WeakMap<Contract<SqlStorage>, Set<string>>();

/** Whether `contract` has been warned of `code` for `keys` in this process; records it as warned. */
function alreadyWarned(
  contract: Contract<SqlStorage>,
  code: string,
  keys: readonly string[],
): boolean {
  const warned = warnedOf.get(contract) ?? new Set<string>();
  warnedOf.set(contract, warned);
  const warning = `${code} ${keys.join(' ')}`;
  if (warned.has(warning)) return true;
  warned.add(warning);
  return false;
}

/**
 * Warns through `options.log`, or the console when it is absent, when `providers`, a runtime's adapter and driver, do not provide a connection capability `contract` requires, and when they provide one it does not require. Each warning is given once per process for a contract, however many runtimes are created for it, as `postgresServerless` creates one per connection. A log that throws does not stop the caller. `verifyContractSignature: false`, which turns off the signature warning, turns these off too.
 */
export function warnOfConnectionCapabilities(
  contract: Contract<SqlStorage>,
  providers: ConnectionProviders,
  options: Pick<RuntimeExecutionOptions, 'log' | 'verifyContractSignature'>,
): void {
  if (options.verifyContractSignature === false) return;
  const log = runtimeLog(options.log);
  const missing = capabilitiesNotProvided(contract, providers);
  if (
    missing.length > 0 &&
    !alreadyWarned(contract, 'CONTRACT.CAPABILITIES_NOT_PROVIDED', missing)
  ) {
    log.warn({
      code: 'CONTRACT.CAPABILITIES_NOT_PROVIDED',
      scope: 'stack-verification',
      missing,
      message: notProvidedByTheConnectionMessage(missing),
    });
  }
  const notRequired = capabilitiesNotRequired(contract, providers);
  if (
    notRequired.length > 0 &&
    !alreadyWarned(contract, 'CONTRACT.CAPABILITIES_NOT_REQUIRED', notRequired)
  ) {
    log.warn({
      code: 'CONTRACT.CAPABILITIES_NOT_REQUIRED',
      scope: 'stack-verification',
      notRequired,
      message: notRequiredByTheContractMessage(notRequired),
    });
  }
}

type IsAny<Type> = 0 extends 1 & Type ? true : false;

/** The keys a list of capabilities names, or `never` for a list whose keys its type does not know. */
type KnownKeys<List> =
  string extends CapabilityKeysIn<List> ? never : Extract<CapabilityKeysIn<List>, string>;

/** At type level, the connection capabilities `Capabilities` requires that neither the adapter's nor the driver's list provides. */
export type CapabilitiesNotProvided<Capabilities, AdapterCapabilities, DriverCapabilities> =
  IsAny<Capabilities> extends true
    ? never
    : Exclude<
        Extract<KnownKeys<Capabilities>, ConnectionCapabilityKey>,
        KnownKeys<AdapterCapabilities> | KnownKeys<DriverCapabilities>
      >;

// True only for a known, non-empty set of names: `never` (nothing missing) and `any` give false.
type NamesSomething<Missing> = [Missing] extends [1 & Missing] ? false : true;

/**
 * Nothing when `Missing` is empty; otherwise a property no value has, named `${Prefix}${name}${Suffix}` for each missing name, so the value given there is a type error that names it.
 *
 * The verdict is the false branch when nothing is missing. For a contract type that is still a type parameter, TypeScript checks only that branch, so a function generic over contracts compiles, and its callers are checked only at run time; the check applies where the contract type is known.
 */
export type NoneMissing<
  Missing extends string,
  Prefix extends string,
  Suffix extends string = '',
> = [NamesSomething<Missing>] extends [true]
  ? { readonly [Name in Missing as `${Prefix}${Name}${Suffix}`]: never }
  : unknown;

interface StackDescriptors {
  readonly adapter: { readonly capabilities?: unknown };
  readonly driver: { readonly capabilities?: unknown };
}

/**
 * Creating a client from `Stack` for `TContract` is a type error naming each connection capability the contract requires that its adapter and driver do not provide. A function generic over contracts is checked only when the client is created (see `NoneMissing`).
 */
export type StackProvides<
  TContract extends Contract<SqlStorage>,
  Stack extends StackDescriptors,
> = NoneMissing<
  CapabilitiesNotProvided<
    TContract['requiredCapabilities'],
    Stack['adapter']['capabilities'],
    Stack['driver']['capabilities']
  >,
  '',
  " is required by the contract but not provided by this client's connection"
>;

const INTERACTIVE_TRANSACTIONS = `${CONNECTION}.interactiveTransactions` as const;

/** The capability a contract requires when the application runs transactions whose statements it sends one at a time. */
export type InteractiveTransactionsCapability = typeof INTERACTIVE_TRANSACTIONS;

type InteractiveTransactionsNotListed<Capabilities> =
  IsAny<Capabilities> extends true
    ? never
    : HasCapabilities<Capabilities, InteractiveTransactionsCapability> extends true
      ? never
      : InteractiveTransactionsCapability;

/** What a `transaction()` callback must also be: nothing for a contract that requires interactive transactions; for any other, a type no callback is, whose error names the capability. */
export type InteractiveTransactionsListed<TContract extends Contract<SqlStorage>> = NoneMissing<
  InteractiveTransactionsNotListed<TContract['requiredCapabilities']>,
  '`transaction()` is unavailable: your contract declares no dependency on `',
  '`'
>;

/** Whether `transaction()` is available for `contract`: it requires interactive transactions. */
export function interactiveTransactionsAvailable(contract: Contract<SqlStorage>): boolean {
  return contract.requiredCapabilities.includes(INTERACTIVE_TRANSACTIONS);
}

/** Refuses `transaction()` for a contract that does not require interactive transactions. */
export function assertInteractiveTransactionsListed(contract: Contract<SqlStorage>): void {
  if (interactiveTransactionsAvailable(contract)) return;
  throw structuredError(
    'ORM.CAPABILITY_MISSING',
    capabilityUnavailableMessage('`transaction()`', [INTERACTIVE_TRANSACTIONS]),
    { meta: { capability: INTERACTIVE_TRANSACTIONS, method: 'transaction' } },
  );
}
