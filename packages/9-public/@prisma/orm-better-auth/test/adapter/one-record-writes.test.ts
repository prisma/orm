import type { CustomAdapter } from '@better-auth/core/db/adapter';
import { describe, expect, it, vi } from 'vitest';
import { prismaAdapter } from '../../src/exports/index';
import { useContractFixture } from '../helpers/contract-fixture';
import { applyContract, emitContract, openSqliteClient } from '../helpers/databases';
import { pslForConfiguration } from '../helpers/printed-psl';

const created = vi.hoisted((): CustomAdapter[] => []);

vi.mock('@better-auth/core/db/adapter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@better-auth/core/db/adapter')>();
  return {
    ...actual,
    createAdapterFactory: (config: Parameters<typeof actual.createAdapterFactory>[0]) =>
      actual.createAdapterFactory({
        ...config,
        adapter: (options) => {
          const adapter = config.adapter(options);
          created.push(adapter);
          return adapter;
        },
      }),
  };
});

const fixture = useContractFixture();

describe('the adapter itself, called without Better Auth in front of it', () => {
  it.each([
    [
      'update',
      (adapter: CustomAdapter) =>
        adapter.update({ model: 'verification', where: [], update: { value: 'x' } }),
    ],
    ['delete', (adapter: CustomAdapter) => adapter.delete({ model: 'verification', where: [] })],
  ] as const)('refuses %s with no where clause, and changes nothing', async (method, write) => {
    const { workDir, emptyContract } = fixture();
    const psl = pslForConfiguration(emptyContract('sqlite'), {});
    const emitted = await emitContract('sqlite', psl, workDir);
    const path = `${workDir.nextPath('database')}.sqlite`;
    await applyContract('sqlite', emitted.json, path, workDir);
    const client = openSqliteClient(emitted.json, path);
    try {
      created.length = 0;
      const betterAuth = prismaAdapter(client)({});
      await betterAuth.create({
        model: 'verification',
        data: {
          identifier: 'i',
          value: 'v',
          expiresAt: new Date(),
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      });
      const [adapter] = created;
      if (adapter === undefined) throw new Error('the adapter factory was not called');
      await expect(write(adapter)).rejects.toThrow(
        expect.objectContaining({
          name: 'BetterAuthError',
          message: `Better Auth's ${method} on model "verification" has no where clause. ${method} changes one record, which a where clause must name.`,
        }),
      );
      expect(
        await betterAuth.findMany({
          model: 'verification',
          where: [{ field: 'value', value: 'v' }],
        }),
      ).toHaveLength(1);
    } finally {
      await client.close();
    }
  });
});
