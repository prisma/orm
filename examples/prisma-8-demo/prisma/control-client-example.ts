import assert from 'node:assert/strict';
import { typescriptContract } from '@prisma/orm-family-sql/contract-ts/config-types';
import { defineConfig } from '@prisma/orm-postgres/config';
import { createPostgresControlClient } from '@prisma/orm-postgres/control';
import { contract } from './contract';

const config = defineConfig({ contract: typescriptContract(contract) });
const contractConfig = config.contract;
assert(contractConfig?.typesModule !== undefined, 'the config has no contract');

const client = createPostgresControlClient();
try {
  const emitted = await client.emit({
    contractConfig: {
      source: contractConfig.source,
      output: contractConfig.output ?? 'contract.json',
      typesModule: contractConfig.typesModule,
    },
  });
  if (!emitted.ok) assert.fail(emitted.failure.summary);
  const { contractJson } = emitted.value;

  const rendered = await client.renderContractDts({
    contract: JSON.parse(contractJson),
    typesModule: contractConfig.typesModule,
  });
  if (!rendered.ok) assert.fail(rendered.failure.summary);
} finally {
  await client.close();
}
