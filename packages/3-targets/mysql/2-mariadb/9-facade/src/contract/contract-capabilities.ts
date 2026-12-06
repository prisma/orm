import { mysqlDriverCapabilities } from '@internal/driver-mysql/capabilities';
import { mariadbCapabilitiesByVersion } from '@internal/target-mariadb/server-version';

/** The capabilities MariaDB 10.11 provides, as keys for `requiredCapabilities`. */
export const mariadb10_11 = mariadbCapabilitiesByVersion['10.11'];
/** The capabilities the connection of the MariaDB driver provides, as keys for `requiredCapabilities`. MariaDB's driver is MySQL's. */
export const mariadbDriver = mysqlDriverCapabilities;
