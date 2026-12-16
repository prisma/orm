import { readFileSync } from 'node:fs';
import { refreshContractSnapshot } from '../../../scripts/refresh-contract-snapshot.mjs';

const [migrationsDir, srcDir] = process.argv.slice(2);
const contractJson = JSON.parse(readFileSync(`${srcDir}/contract.json`, 'utf8'));
const contractDts = readFileSync(`${srcDir}/contract.d.ts`, 'utf8');
console.log(
  await refreshContractSnapshot(migrationsDir, contractJson.storage.storageHash, {
    contractJson,
    contractDts,
  }),
);
