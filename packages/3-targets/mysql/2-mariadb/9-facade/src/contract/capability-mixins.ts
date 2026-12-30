import type { CapabilityMixin } from '@internal/config/config-types';
import { mariadb10_11, mariadbDriver } from './contract-capabilities';

/** The lists this package exports, supplied under the same names as mixins a Prisma schema's `capabilities` block includes, such as `+mariadb10_11`. */
export const capabilityMixins: readonly CapabilityMixin[] = [
  {
    name: 'mariadb10_11',
    keys: mariadb10_11,
    description: 'The capabilities MariaDB 10.11 provides',
  },
  {
    name: 'mariadbDriver',
    keys: mariadbDriver,
    description: 'The capabilities the connection of the MariaDB driver provides',
  },
];
