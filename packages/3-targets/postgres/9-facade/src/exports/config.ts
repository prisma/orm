export type { RequiredCapabilities } from '@internal/sql-contract/capability-providers';
export type { PostgresConfigOptions, PostgresContractEntry } from '../config/define-config';
export { defineConfig } from '../config/define-config';
export { type Prisma7SchemaOptions, prisma7Schema } from '../config/prisma7-schema';
export { capabilityMixins } from '../contract/capability-mixins';
export {
  postgres15,
  postgres16,
  postgres17,
  postgres18,
  postgresDriver,
} from '../contract/contract-capabilities';
