import type { Contract } from '@internal/contract/types';
import {
  capabilityKeysText,
  capabilityUnavailableMessage,
} from '@internal/sql-contract/capability-messages';
import { CONNECTION } from '@internal/sql-contract/capability-providers';
import type { SqlStorage } from '@internal/sql-contract/types';
import { structuredError } from '@internal/utils/structured-error';
import { runtimeLog } from './console-log';
import type { RuntimeExecutionOptions } from './sql-runtime';

/*
 * A contract names each capability by who is expected to provide it: `db.` for the database, and `conn.` for the connection, which the adapter and the driver provide. Extensions provide none. The run-time function and the types below check only the connection's.
 */

type CapabilitySet = Readonly<Record<string, unknown>> | undefined;

function flagIn(set: CapabilitySet, namespace: string, flag: string): unknown {
  const flags = set?.[namespace];
  return typeof flags === 'object' && flags !== null ? Reflect.get(flags, flag) : undefined;
}

interface ConnectionProviders {
  readonly adapter: { readonly capabilities?: CapabilitySet };
  readonly driver: { readonly capabilities?: CapabilitySet };
}

/** The connection capabilities `contract` requires, as `conn.flag`, that neither the adapter nor the driver provides. */
export function capabilitiesNotProvided(
  contract: Contract<SqlStorage>,
  providers: ConnectionProviders,
): readonly string[] {
  const isProvided = (flag: string) =>
    [providers.adapter.capabilities, providers.driver.capabilities].some(
      (set) => flagIn(set, CONNECTION, flag) === true,
    );

  return Object.entries(contract.requiredCapabilities[CONNECTION] ?? {})
    .filter(([flag, required]) => required && !isProvided(flag))
    .map(([flag]) => `${CONNECTION}.${flag}`);
}

function notProvidedByTheConnectionMessage(missing: readonly string[]): string {
  const [it, provides] = missing.length === 1 ? ['it', 'provides it'] : ['them', 'provides them'];
  return `Your contract requires ${capabilityKeysText(missing)}, which this client's connection does not provide. Remove ${it} from your contract's required capabilities, or connect with a driver that ${provides}.`;
}

/**
 * Warns through `options.log`, or the console when it is absent, when `providers`, a runtime's adapter and driver, do not provide a connection capability `contract` requires. A log that throws does not stop the caller. `verifyContractSignature: false`, which turns off the signature warning, turns this one off too.
 */
export function warnOfCapabilitiesNotProvided(
  contract: Contract<SqlStorage>,
  providers: ConnectionProviders,
  options: Pick<RuntimeExecutionOptions, 'log' | 'verifyContractSignature'>,
): void {
  if (options.verifyContractSignature === false) return;
  const missing = capabilitiesNotProvided(contract, providers);
  if (missing.length === 0) return;
  runtimeLog(options.log).warn({
    code: 'CONTRACT.CAPABILITIES_NOT_PROVIDED',
    scope: 'stack-verification',
    missing,
    message: notProvidedByTheConnectionMessage(missing),
  });
}

// A contract's capabilities type can be its literal flags intersected with the wide matrix every contract has, so the index signature is dropped before the flags are named.
type Known<Set> = {
  [Key in keyof Set as string extends Key ? never : Key]: Set[Key];
};

type IsAny<Type> = 0 extends 1 & Type ? true : false;

type EnabledFlagNames<Set> = Set extends unknown
  ? {
      [Namespace in keyof Known<Set> & string]: {
        [Flag in keyof Known<Known<Set>[Namespace]> & string]: Known<
          Known<Set>[Namespace]
        >[Flag] extends true
          ? `${Namespace}.${Flag}`
          : never;
      }[keyof Known<Known<Set>[Namespace]> & string];
    }[keyof Known<Set> & string]
  : never;

type ConnectionOf<Set> = Set extends unknown
  ? typeof CONNECTION extends keyof Known<Set>
    ? { readonly [CONNECTION]: Known<Set>[typeof CONNECTION] }
    : Record<never, never>
  : never;

/** At type level, the connection capabilities `Capabilities` requires that neither the adapter's nor the driver's set provides. */
export type CapabilitiesNotProvided<Capabilities, AdapterCapabilities, DriverCapabilities> =
  IsAny<Capabilities> extends true
    ? never
    : Exclude<
        EnabledFlagNames<ConnectionOf<Capabilities>>,
        EnabledFlagNames<AdapterCapabilities> | EnabledFlagNames<DriverCapabilities>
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
export interface InteractiveTransactionsCapability {
  readonly [CONNECTION]: { readonly interactiveTransactions: true };
}

type InteractiveTransactionsNotListed<Capabilities> =
  IsAny<Capabilities> extends true
    ? never
    : Capabilities extends InteractiveTransactionsCapability
      ? never
      : typeof INTERACTIVE_TRANSACTIONS;

/** What a `transaction()` callback must also be: nothing for a contract that requires interactive transactions; for any other, a type no callback is, whose error names the capability. */
export type InteractiveTransactionsListed<TContract extends Contract<SqlStorage>> = NoneMissing<
  InteractiveTransactionsNotListed<TContract['requiredCapabilities']>,
  '`transaction()` is unavailable: your contract declares no dependency on `',
  '`'
>;

/** Whether `transaction()` is available for `contract`: it requires interactive transactions. */
export function interactiveTransactionsAvailable(contract: Contract<SqlStorage>): boolean {
  return contract.requiredCapabilities[CONNECTION]?.['interactiveTransactions'] === true;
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
