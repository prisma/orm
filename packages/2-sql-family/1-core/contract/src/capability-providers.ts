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

type CapabilityFlags = Readonly<Record<string, boolean>>;

/** Capabilities a database provides, such as one version's row in a target's table of versions. */
export interface DatabaseCapabilities {
  readonly [DATABASE]: CapabilityFlags;
}

/** Capabilities a connection provides, as its driver declares them, or on MySQL, MariaDB and SQLite its adapter. */
export interface ConnectionCapabilities {
  readonly [CONNECTION]: CapabilityFlags;
}
