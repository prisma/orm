import { defineContract, sqlite3_38, sqliteDriver } from '../../src/exports/contract-builder';

export const contract = defineContract({ requiredCapabilities: [...sqlite3_38, ...sqliteDriver] });
