import { mysqlDriverCapabilities } from '@internal/driver-mysql/capabilities';
import { mysqlCapabilitiesByVersion } from '@internal/target-mysql/server-version';

/** The capabilities MySQL 8.4 provides, as keys for `requiredCapabilities`. */
export const mysql8_4 = mysqlCapabilitiesByVersion['8.4'];
/** The capabilities the connection of the MySQL driver provides, as keys for `requiredCapabilities`. */
export const mysqlDriver = mysqlDriverCapabilities;
