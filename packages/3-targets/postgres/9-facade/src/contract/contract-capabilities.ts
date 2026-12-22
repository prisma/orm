import { postgresDriverCapabilities } from '@internal/driver-postgres/capabilities';
import { postgresCapabilitiesByVersion } from '@internal/target-postgres/server-version';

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
