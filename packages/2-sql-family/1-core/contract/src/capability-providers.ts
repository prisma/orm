/** The namespace of the capabilities a contract expects the database to provide. */
export const DATABASE = 'db';

/** The namespace of the capabilities a contract expects the connection, its adapter and driver, to provide. */
export const CONNECTION = 'conn';

/** Who a contract expects to provide a capability, as the namespace of its key. */
export type CapabilityProvider = typeof DATABASE | typeof CONNECTION;

const capabilityProviders: readonly CapabilityProvider[] = Object.freeze([DATABASE, CONNECTION]);

export function isCapabilityProvider(namespace: string): namespace is CapabilityProvider {
  return capabilityProviders.some((provider) => provider === namespace);
}

/** A capability as a contract's list of required capabilities names it: who is expected to provide it and its flag, such as `db.returning`. */
export type CapabilityKey = `${CapabilityProvider}.${string}`;

/** A capability the database provides, such as `db.returning`. */
export type DatabaseCapabilityKey = `${typeof DATABASE}.${string}`;

/** A capability the connection provides, such as `conn.interactiveTransactions`. */
export type ConnectionCapabilityKey = `${typeof CONNECTION}.${string}`;

/** Capabilities a database provides, such as one version's row in a target's table of versions. */
export type DatabaseCapabilities = readonly DatabaseCapabilityKey[];

/** Capabilities a connection provides, as its driver declares them, or on MySQL, MariaDB and SQLite its adapter. */
export type ConnectionCapabilities = readonly ConnectionCapabilityKey[];

/** Whether `key` is a capability key: `db.` or `conn.` followed by a flag that is not empty. */
export function isCapabilityKey(key: unknown): key is CapabilityKey {
  if (typeof key !== 'string') return false;
  const dot = key.indexOf('.');
  return dot > 0 && dot < key.length - 1 && isCapabilityProvider(key.slice(0, dot));
}

/** The keys in `keys` that `provider` is expected to provide. */
export function capabilityKeysProvidedBy(
  keys: readonly string[],
  provider: CapabilityProvider,
): readonly string[] {
  return keys.filter((key) => key.startsWith(`${provider}.`));
}

/** The keys a list of capabilities holds, or `never` for a value that is not a list. Indexing rather than inferring keeps the literal keys of a list typed as `readonly string[]` intersected with its literal keys, as a contract's type gives it. */
export type CapabilityKeysIn<Capabilities> = Capabilities extends readonly unknown[]
  ? Capabilities[number]
  : never;

/**
 * Whether `Capabilities`, a contract's list of required capabilities as its type gives it, holds every key in `Required`. A list whose keys the type does not know, such as `readonly string[]`, holds none, so a method that needs a capability is absent until the contract's type is known.
 */
export type HasCapabilities<Capabilities, Required extends string> =
  string extends CapabilityKeysIn<Capabilities>
    ? false
    : [Required] extends [CapabilityKeysIn<Capabilities>]
      ? true
      : false;
