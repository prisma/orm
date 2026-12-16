import type { CapabilityMixin } from '@internal/config/config-types';
import { mysql8_4, mysqlDriver } from './contract-capabilities';

/** The lists this package exports, supplied under the same names as mixins a Prisma schema's `capabilities` block includes, such as `+mysql8_4`. */
export const capabilityMixins: readonly CapabilityMixin[] = [
  { name: 'mysql8_4', keys: mysql8_4, description: 'The capabilities MySQL 8.4 provides' },
  {
    name: 'mysqlDriver',
    keys: mysqlDriver,
    description: 'The capabilities the connection of the MySQL driver provides',
  },
];
