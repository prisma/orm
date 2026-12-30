import type { CapabilityMixin } from '@internal/config/config-types';
import {
  postgres15,
  postgres16,
  postgres17,
  postgres18,
  postgresDriver,
} from './contract-capabilities';

/** The lists this package exports, supplied under the same names as mixins a Prisma schema's `capabilities` block includes, such as `+postgres18`. */
export const capabilityMixins: readonly CapabilityMixin[] = [
  { name: 'postgres15', keys: postgres15, description: 'The capabilities PostgreSQL 15 provides' },
  { name: 'postgres16', keys: postgres16, description: 'The capabilities PostgreSQL 16 provides' },
  { name: 'postgres17', keys: postgres17, description: 'The capabilities PostgreSQL 17 provides' },
  { name: 'postgres18', keys: postgres18, description: 'The capabilities PostgreSQL 18 provides' },
  {
    name: 'postgresDriver',
    keys: postgresDriver,
    description: 'The capabilities the connection of the PostgreSQL driver provides',
  },
];
