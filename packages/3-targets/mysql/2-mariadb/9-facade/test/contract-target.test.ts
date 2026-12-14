import { defineConfig as mysqlDefineConfig } from '@internal/mysql/config';
import { createMysqlControlClient } from '@internal/mysql/control';
import { resolve } from 'pathe';
import { describe, expect, it } from 'vitest';
import { defineConfig } from '../src/config/define-config';
import { createMariadbControlClient } from '../src/exports/control';

const fixture = (name: string) => `${resolve(import.meta.dirname, 'fixtures', name)}.ts` as const;

async function emitFailure(
  client: ReturnType<typeof createMariadbControlClient>,
  contract: ReturnType<typeof defineConfig>['contract'],
): Promise<unknown> {
  if (contract?.typesModule === undefined) {
    throw new Error('defineConfig set no contract or no contract types module');
  }
  try {
    const result = await client.emit({
      contractConfig: {
        source: contract.source,
        output: contract.output ?? 'contract.json',
        typesModule: contract.typesModule,
      },
    });
    return result.ok ? 'emitted' : result.failure;
  } finally {
    await client.close();
  }
}

describe('a TypeScript contract built for another target', () => {
  it("is refused by MariaDB's defineConfig when it was built with MySQL's defineContract, naming both targets", async () => {
    const contract = fixture('mysql-contract');
    expect(
      await emitFailure(createMariadbControlClient(), defineConfig({ contract }).contract),
    ).toMatchObject({
      code: 'CONTRACT_SOURCE_INVALID',
      summary: `The TypeScript contract "${contract}" was built for target "mysql", but the config is for target "mariadb".`,
      why: 'The contract file imports defineContract from the package for target "mysql".',
      meta: {
        code: 'CONTRACT.TARGET_MISMATCH',
        contract,
        expected: 'mariadb',
        actual: 'mysql',
      },
    });
  });

  it("is refused by MySQL's defineConfig when it was built with MariaDB's defineContract, naming both targets", async () => {
    const contract = fixture('example-contract');
    expect(
      await emitFailure(createMysqlControlClient(), mysqlDefineConfig({ contract }).contract),
    ).toMatchObject({
      code: 'CONTRACT_SOURCE_INVALID',
      summary: `The TypeScript contract "${contract}" was built for target "mariadb", but the config is for target "mysql".`,
      why: 'The contract file imports defineContract from the package for target "mariadb".',
      meta: {
        code: 'CONTRACT.TARGET_MISMATCH',
        contract,
        expected: 'mysql',
        actual: 'mariadb',
      },
    });
  });
});
