import { defineContract, postgres17 } from '../../../src/exports/contract-builder';

export const contract = defineContract({ requiredCapabilities: postgres17 });
