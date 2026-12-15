import { resolve } from 'pathe';
import { describe, expect, it } from 'vitest';
import { defineConfig } from '../../src/config/define-config';
import { createMysqlControlClient } from '../../src/exports/control';

describe('a TypeScript contract module that defineConfig refuses', () => {
  it("is refused at emit by MySQL's defineConfig, naming both targets", async () => {
    const contractPath =
      `${resolve(import.meta.dirname, '../fixtures', 'postgres-target-contract')}.ts` as const;
    const { contract } = defineConfig({ contract: contractPath });
    if (contract?.typesModule === undefined) {
      throw new Error('defineConfig set no contract or no contract types module');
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
      expect(result.ok ? 'emitted' : result.failure).toMatchObject({
        code: 'CONTRACT_SOURCE_INVALID',
        summary: `The TypeScript contract "${contractPath}" was built for target "postgres", but the config is for target "mysql".`,
        meta: {
          code: 'CONTRACT.TARGET_MISMATCH',
          contract: contractPath,
          expected: 'mysql',
          actual: 'postgres',
        },
      });
    } finally {
      await client.close();
    }
  });

  it('refuses at emit an export that is not a contract, naming the file, instead of failing while it emits', async () => {
    const contractPath =
      `${resolve(import.meta.dirname, '../fixtures', 'not-a-contract')}.ts` as const;
    const { contract } = defineConfig({ contract: contractPath });
    if (contract?.typesModule === undefined) {
      throw new Error('defineConfig set no contract or no contract types module');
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
      expect(result.ok ? 'emitted' : result.failure).toMatchObject({
        code: 'CONTRACT_SOURCE_INVALID',
        summary: `The TypeScript contract "${contractPath}" exports a value that is not a SQL contract.`,
        meta: { code: 'CONTRACT.EXPORT_INVALID', path: contractPath, reason: 'not-a-contract' },
      });
    } finally {
      await client.close();
    }
  });
});
