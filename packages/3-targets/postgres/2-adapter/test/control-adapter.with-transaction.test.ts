import { createPostgresBuiltinCodecLookup } from '@internal/target-postgres/codec-registry';
import { createPostgresBuiltinDataTypeLookup } from '@internal/target-postgres/test';
import { describe, expect, it } from 'vitest';
import { createTestPostgresControlAdapter } from './helpers/test-control-adapter';

function createCapturingDriver() {
  const statements: string[] = [];
  const calls: { readonly sql: string; readonly params: readonly unknown[] | undefined }[] = [];
  return {
    familyId: 'sql' as const,
    targetId: 'postgres' as const,
    async query<Row = Record<string, unknown>>(sql: string, params?: readonly unknown[]) {
      statements.push(sql);
      calls.push({ sql, params });
      return { rows: [] as Row[] };
    },
    async close() {},
    statements,
    calls,
  };
}

describe('PostgresControlAdapter.withTransaction', () => {
  const adapter = createTestPostgresControlAdapter(
    createPostgresBuiltinCodecLookup(),
    createPostgresBuiltinDataTypeLookup(),
  );

  it('wraps a callback that resolves in BEGIN and COMMIT and returns its value', async () => {
    const driver = createCapturingDriver();

    const result = await adapter.withTransaction(driver, async () => {
      await driver.query('UPDATE signature');
      return 'done';
    });

    expect(result).toBe('done');
    expect(driver.statements).toEqual(['BEGIN', 'UPDATE signature', 'COMMIT']);
  });

  it('rolls back a callback that throws and rethrows its error', async () => {
    const driver = createCapturingDriver();
    const failure = new Error('signature write failed');

    await expect(
      adapter.withTransaction(driver, async () => {
        await driver.query('UPDATE signature');
        throw failure;
      }),
    ).rejects.toBe(failure);

    expect(driver.statements).toEqual(['BEGIN', 'UPDATE signature', 'ROLLBACK']);
  });

  describe('when ROLLBACK itself fails', () => {
    const rollbackFailure = new Error('connection lost');
    const failingRollbackDriver = {
      familyId: 'sql' as const,
      targetId: 'postgres' as const,
      async query<Row = Record<string, unknown>>(sql: string) {
        if (sql === 'ROLLBACK') throw rollbackFailure;
        return { rows: [] as Row[] };
      },
      async close() {},
    };

    it('rethrows the error that caused the rollback, with the rollback error as its cause', async () => {
      const failure = new Error('signature write failed');

      await expect(
        adapter.withTransaction(failingRollbackDriver, async () => {
          throw failure;
        }),
      ).rejects.toBe(failure);
      expect(failure.cause).toBe(rollbackFailure);
    });

    it('keeps the cause the original error already has', async () => {
      const original = new Error('constraint violated');
      const failure = new Error('signature write failed', { cause: original });

      await expect(
        adapter.withTransaction(failingRollbackDriver, async () => {
          throw failure;
        }),
      ).rejects.toBe(failure);
      expect(failure.cause).toBe(original);
    });
  });
});

describe('PostgresControlAdapter.lockSignature', () => {
  const adapter = createTestPostgresControlAdapter(
    createPostgresBuiltinCodecLookup(),
    createPostgresBuiltinDataTypeLookup(),
  );

  it('takes the one advisory lock of the signature table, whatever the space or contract', async () => {
    const driver = createCapturingDriver();

    await adapter.lockSignature(driver);

    expect(driver.calls).toEqual([
      {
        sql: 'select pg_advisory_xact_lock(hashtext($1))',
        params: ['prisma_8.contract.marker'],
      },
    ]);
  });
});
