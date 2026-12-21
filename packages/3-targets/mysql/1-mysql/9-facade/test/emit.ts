import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import mysql from '@internal/target-mysql/control';
import { resolve } from 'pathe';
import { defineConfig } from '../src/config/define-config';
import { mysql8_4, mysqlDriver } from '../src/contract/contract-capabilities';
import { createMysqlControlClient } from '../src/exports/control';

/** Emits `test/fixtures/<name>.prisma` for MySQL in memory, as `contract emit` does, and loads the contract as the CLI loads it. */
export async function emitFixture(name: string): Promise<Contract<SqlStorage>> {
  return (await emitContractFile(`${name}.prisma`)).contract;
}

export async function emitContractFile(
  fileName: string,
): Promise<{ readonly contract: Contract<SqlStorage>; readonly contractJson: unknown }> {
  const path = resolve(import.meta.dirname, 'fixtures', fileName);
  const { contract } = defineConfig({
    contract: path.endsWith('.ts')
      ? (path as `${string}.ts`)
      : { path, requiredCapabilities: [...mysql8_4, ...mysqlDriver] },
  });
  if (contract?.typesModule === undefined) {
    throw new Error('defineConfig set no contract types module');
  }
  const client = createMysqlControlClient();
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
    return { contract: mysql.contractSerializer.deserializeContract(contractJson), contractJson };
  } finally {
    await client.close();
  }
}
