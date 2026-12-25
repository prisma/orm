import { readFileSync } from 'node:fs';
import { assertContractHashes, type SavedContractHashes } from '@internal/contract/hashing';
import { contractFromJson } from '@internal/postgres/static';
import { normalizeSqlStorage } from '@internal/sql-contract/normal-form';
import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { beforeAll, describe, expect, it } from 'vitest';
import { readPsl } from '../psl-print/print-and-read-back';
import { timeouts, withPushedContractRuntime } from '../sql-orm-client/integration-helpers';
import type { Contract } from './fixtures/view/generated/contract';
import contractJson from './fixtures/view/generated/contract.json' with { type: 'json' };

const serializer = new PostgresContractSerializer();

let built: Awaited<ReturnType<typeof readPsl>>;

beforeAll(async () => {
  built = await readPsl(
    readFileSync(new URL('./fixtures/view/contract.prisma', import.meta.url), 'utf8'),
  );
});

const savedContract = (name: string) =>
  JSON.parse(
    readFileSync(
      new URL(
        `../../../../packages/2-sql-family/1-core/contract/test/fixtures/hash-rules/${name}.json`,
        import.meta.url,
      ),
      'utf8',
    ),
  );

describe('a contract with a view on PostgreSQL', () => {
  it('is emitted in format version 2, as the saved contract behind the SQL hash tests has it', () => {
    expect(contractJson.formatVersion).toBe(2);
    expect(contractJson.storage).toEqual(savedContract('postgres-view').storage);
  });

  it('has the hashes computed from it, as it was emitted and as it is printed after reading', () => {
    const contract = contractFromJson<Contract>(contractJson);
    const printed = serializer.serializeContract(contract);
    expect(printed['formatVersion']).toBe(2);
    expect(contractJson.storage.storageHash).toBe(built.storage.storageHash);
    const file: SavedContractHashes['contract'] = JSON.parse(JSON.stringify(printed));
    const { storageHash } = built.storage;
    const { profileHash } = built;
    expect(() =>
      assertContractHashes({
        contracts: [
          { name: 'emitted', contract: contractJson, storageHash, profileHash },
          { name: 'printed', contract: file, storageHash, profileHash },
        ],
        normalizeStorage: normalizeSqlStorage,
      }),
    ).not.toThrow();
  });

  it('is refused in a version 1 file', () => {
    expect(() => contractFromJson({ ...contractJson, formatVersion: 1 })).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VALIDATION_FAILED',
        message: expect.stringContaining('the view "public.customer_totals"'),
      }),
    );
  });

  it(
    'is not signed on a database without the view, and Prisma does not create it',
    async () => {
      await expect(withPushedContractRuntime(built, async () => {})).rejects.toThrow(
        'The database has no view \\"customer_totals\\".',
      );
    },
    timeouts.spinUpPpgDev,
  );
});
