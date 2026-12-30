import { sqliteDriverCapabilities } from '@internal/driver-sqlite/capabilities';
import { sqliteCapabilitiesByVersion } from '@internal/target-sqlite/server-version';

/** The capabilities SQLite 3.38 provides, as keys for `requiredCapabilities`. */
export const sqlite3_38 = sqliteCapabilitiesByVersion['3.38'];
/** The capabilities SQLite 3.39 provides, as keys for `requiredCapabilities`. */
export const sqlite3_39 = sqliteCapabilitiesByVersion['3.39'];
/** The capabilities the connection of the SQLite driver provides, as keys for `requiredCapabilities`. */
export const sqliteDriver = sqliteDriverCapabilities;
