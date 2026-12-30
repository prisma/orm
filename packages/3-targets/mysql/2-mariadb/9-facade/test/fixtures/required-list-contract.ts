import { defineContract, mariadb10_11 } from '../../src/exports/contract-builder';

export const contract = defineContract({
  requiredCapabilities: [...mariadb10_11],
});
