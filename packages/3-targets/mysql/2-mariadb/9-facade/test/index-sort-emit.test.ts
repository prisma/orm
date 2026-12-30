import { describe, expect, it } from 'vitest';
import { emitContractFile } from './emit';

describe('the index ordering example at contract emit on MariaDB', () => {
  it('emits the same contract from the Prisma schema and from TypeScript', async () => {
    const [fromPsl, fromTypeScript] = await Promise.all([
      emitContractFile('sorted-example.prisma'),
      emitContractFile('sorted-example-contract.ts'),
    ]);
    expect(fromTypeScript.contractJson).toEqual(fromPsl.contractJson);
  });

  it('refuses a nulls placement from the Prisma schema, naming db.indexNullsOrder', async () => {
    await expect(emitContractFile('sorted-example-nulls.prisma')).rejects.toThrow(
      /PSL_INDEX_NULLS_ORDER_UNSUPPORTED_TARGET.*db\.indexNullsOrder/,
    );
  });

  it('refuses a nulls placement from TypeScript, naming db.indexNullsOrder', async () => {
    await expect(emitContractFile('sorted-example-nulls-contract.ts')).rejects.toThrow(
      /CONTRACT\.INDEX_INVALID[\s\S]*db\.indexNullsOrder|db\.indexNullsOrder[\s\S]*CONTRACT\.INDEX_INVALID/,
    );
  });
});
