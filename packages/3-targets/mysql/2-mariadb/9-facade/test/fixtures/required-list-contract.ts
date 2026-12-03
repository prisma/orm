import { defineContract, mariadb10_11, mariadbDriver } from '../../src/exports/contract-builder';

export const contract = defineContract({
  requiredCapabilities: [...mariadb10_11, ...mariadbDriver],
});
