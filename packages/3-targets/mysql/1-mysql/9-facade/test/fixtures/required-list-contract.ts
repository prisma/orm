import { defineContract, mysql8_4, mysqlDriver } from '../../src/exports/contract-builder';

export const contract = defineContract({ requiredCapabilities: [...mysql8_4, ...mysqlDriver] });
