/** The namespace of the capabilities a contract expects the database to provide. */
export const DATABASE = 'db';

/** The namespace of the capabilities a contract expects the connection, its adapter and driver, to provide. */
export const CONNECTION = 'conn';

/** A provider whose capabilities a check selects by the prefix of their keys: signing compares the `db.` keys with the database, and the client compares the `conn.` keys with its connection. Any other key is stored and hashed like these, and no check selects it. */
export type CapabilityProvider = typeof DATABASE | typeof CONNECTION;

/** What a contract requires: the keys of every capability it depends on, as its author lists them. */
export type RequiredCapabilities = readonly string[];

/** What a component provides: the keys of the capabilities a target, adapter or driver declares. */
export type ProvidedCapabilities = readonly string[];

/** A capability the database provides, such as `db.returning`. */
export type DatabaseCapabilityKey = `${typeof DATABASE}.${string}`;

/** A capability the connection provides, such as `conn.interactiveTransactions`. */
export type ConnectionCapabilityKey = `${typeof CONNECTION}.${string}`;

/** Capabilities a database provides, such as one version's row in a target's table of versions. */
export type DatabaseCapabilities = readonly DatabaseCapabilityKey[];

/** For each version a target supports, the database capabilities that version provides. A key is a whole major version (`15`) or `major.minor` (`'8.4'`). */
export type CapabilitiesByVersion = Readonly<
  Record<number | `${number}.${number}`, DatabaseCapabilities>
>;

/** Capabilities a connection provides, as its driver declares them, or on MySQL, MariaDB and SQLite its adapter. */
export type ConnectionCapabilities = readonly ConnectionCapabilityKey[];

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
