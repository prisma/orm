/**
 * MySQL's adapter declares no capabilities: every MySQL capability key names a fact about the database, which the target declares by version, or about the connection, which the driver declares. MariaDB's adapter declares this list too.
 */
export const mysqlAdapterCapabilities = Object.freeze([] as const);
