import type { DatabaseConfigRecord } from '@internal/framework-components/control';

/**
 * The config of a fake database, which records the database's policies apart from every contract space's signature, as every target does.
 */
export function databaseConfig(policies?: unknown): DatabaseConfigRecord {
  return { policies };
}
