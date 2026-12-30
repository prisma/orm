import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import mariadb from '@internal/target-mariadb/control';
import { resolve } from 'pathe';
import { defineConfig } from '../src/config/define-config';
import { mariadb10_11, mariadbDriver } from '../src/contract/contract-capabilities';
import { createMariadbControlClient } from '../src/exports/control';

export interface EmittedContract {
  readonly contract: Contract<SqlStorage>;
  readonly contractJson: unknown;
  readonly contractDts: string;
}

/** Emits `test/fixtures/<name>.prisma` for MariaDB in memory, as `contract emit` does, and loads the contract as the CLI loads it. */
export function emitFixture(name: string): Promise<EmittedContract> {
  return emitContractFile(`${name}.prisma`);
}

/** Emits the contract file `test/fixtures/<fileName>`, a Prisma schema or a TypeScript contract, for MariaDB in memory, as `contract emit` does. */
export async function emitContractFile(fileName: string): Promise<EmittedContract> {
  const path = resolve(import.meta.dirname, 'fixtures', fileName);
  const { contract } = defineConfig({
    contract: path.endsWith('.ts')
      ? (path as `${string}.ts`)
      : { path, requiredCapabilities: [...mariadb10_11, ...mariadbDriver] },
  });
  if (contract?.typesModule === undefined) {
    throw new Error('defineConfig set no contract types module');
  }
  const client = createMariadbControlClient();
  try {
    const result = await client.emit({
      contractConfig: {
        source: contract.source,
        output: contract.output ?? 'contract.json',
        typesModule: contract.typesModule,
      },
    });
    if (!result.ok) throw new Error(JSON.stringify(result.failure));
    const contractJson: unknown = JSON.parse(result.value.contractJson);
    return {
      contract: mariadb.contractSerializer.deserializeContract(contractJson),
      contractJson,
      contractDts: result.value.contractDts,
    };
  } finally {
    await client.close();
  }
}
