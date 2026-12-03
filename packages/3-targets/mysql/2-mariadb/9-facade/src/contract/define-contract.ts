import { mariadbAdapterContractContributions } from '@internal/adapter-mariadb/adapter';
import {
  createMysqlDefineContract,
  type MysqlDefineContract,
} from '@internal/mysql/define-contract';
import { requiredCapabilitiesFix } from '@internal/sql-contract/required-capabilities';
import mariadbPack from '@internal/target-mariadb/pack';
import { moduleBase } from '../config/module-base';
import { requiredCapabilityLists } from './required-capability-lists';

/** MariaDB's `defineContract`: MySQL's, applied to MariaDB's pack and adapter, so the contract carries target `mariadb`. */
export const defineContract: MysqlDefineContract<
  typeof mariadbPack,
  typeof mariadbAdapterContractContributions
> = createMysqlDefineContract({
  target: mariadbPack,
  adapter: mariadbAdapterContractContributions,
  requiredCapabilitiesFix: requiredCapabilitiesFix(
    `${moduleBase}/contract-builder`,
    requiredCapabilityLists,
  ),
});
