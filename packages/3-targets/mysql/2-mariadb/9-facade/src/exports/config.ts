export type { RequiredCapabilities } from '@internal/sql-contract/capability-providers';
export type { MariadbConfigOptions, MariadbContractEntry } from '../config/define-config';
export { defineConfig } from '../config/define-config';
export { capabilityMixins } from '../contract/capability-mixins';
export { mariadb10_11, mariadbDriver } from '../contract/contract-capabilities';
