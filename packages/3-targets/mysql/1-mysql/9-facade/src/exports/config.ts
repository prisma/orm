export type { RequiredCapabilities } from '@internal/sql-contract/capability-providers';
export type {
  MysqlConfigComponents,
  MysqlConfigOptions,
  MysqlContractEntry,
  MysqlDefineConfig,
} from '../config/define-config';
export { createMysqlDefineConfig, defineConfig } from '../config/define-config';
export { mysql8_4, mysqlDriver } from '../contract/contract-capabilities';
