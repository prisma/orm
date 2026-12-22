import type { CapabilityMixin } from '@internal/config/config-types';
import { sqlite3_38, sqlite3_39, sqliteDriver } from './contract-capabilities';

/** The lists this package exports, supplied under the same names as mixins a Prisma schema's `capabilities` block includes, such as `+sqlite3_38`. */
export const capabilityMixins: readonly CapabilityMixin[] = [
  { name: 'sqlite3_38', keys: sqlite3_38, description: 'The capabilities SQLite 3.38 provides' },
  { name: 'sqlite3_39', keys: sqlite3_39, description: 'The capabilities SQLite 3.39 provides' },
  {
    name: 'sqliteDriver',
    keys: sqliteDriver,
    description: 'The capabilities the connection of the SQLite driver provides',
  },
];
