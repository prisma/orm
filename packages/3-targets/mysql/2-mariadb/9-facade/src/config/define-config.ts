import {
  createMysqlDefineConfig,
  type MysqlConfigOptions,
  type MysqlContractEntry,
  type MysqlDefineConfig,
} from '@internal/mysql/config';
import mariadbPackRef from '@internal/target-mariadb/pack';
import { capabilityMixins } from '../contract/capability-mixins';
import {
  driverCapabilityList,
  requiredCapabilityLists,
} from '../contract/required-capability-lists';
import {
  configModule,
  contractBuilderModule,
  contractTypesModule,
  controlComponents,
  migrationModule,
} from './components';

export type MariadbConfigOptions<Path extends string = string> = MysqlConfigOptions<
  'mariadb',
  Path
>;

/** A Prisma schema's contract entry in a MariaDB project's config: its path, and the capabilities the contract requires when its schema has no `capabilities` block. */
export type MariadbContractEntry<Path extends string = string> = MysqlContractEntry<Path>;

/** The `prisma.config.ts` of a MariaDB project, whose contract is a TypeScript contract in a `.ts` file or a Prisma schema: a `.prisma` file or a glob, whose `capabilities` block or entry lists the capabilities the contract requires. */
export const defineConfig: MysqlDefineConfig<'mariadb'> = createMysqlDefineConfig({
  ...controlComponents,
  pack: mariadbPackRef,
  typesModule: contractTypesModule,
  migrationModule,
  contractBuilderModule,
  configModule,
  requiredCapabilityLists,
  driverCapabilityList,
  capabilityMixins,
});
