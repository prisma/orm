import { fileURLToPath } from 'node:url';
import postgresAdapter from '@internal/adapter-postgres/control';
import { createControlClient } from '@internal/cli/control-api';
import postgresDriver from '@internal/driver-postgres/control';
import sqlFamily from '@internal/family-sql/control';
import { capabilityMixins } from '@internal/postgres/config';
import { prismaContract } from '@internal/sql-contract-psl/provider';
import postgresTarget from '@internal/target-postgres/control';
import postgresPack from '@internal/target-postgres/pack';
import { postgresCreateNamespace } from '@internal/target-postgres/types';
import { describe, expect, it } from 'vitest';
import hstore from '../src/exports/control';

const schemaPath = fileURLToPath(new URL('./fixtures/schema.prisma', import.meta.url));

describe('the contract.d.ts emitted for a PSL schema with hstore composed', () => {
  it('imports the hstore codec and operation types and adds them to the contract types', async () => {
    const client = createControlClient({
      family: sqlFamily,
      target: postgresTarget,
      adapter: postgresAdapter,
      driver: postgresDriver,
      extensions: [hstore],
    });
    const emitted = await client.emit({
      contractConfig: {
        source: prismaContract(schemaPath, {
          capabilityMixins,
          target: postgresPack,
          createNamespace: postgresCreateNamespace,
        }).source,
        output: 'contract.json',
        typesModule: '@internal/postgres/contract-types',
      },
    });
    if (!emitted.ok) expect.unreachable(JSON.stringify(emitted.failure, null, 2));
    const dts = emitted.value.contractDts;

    expect(dts).toContain(
      "import type { CodecTypes as HstoreTypes } from '@internal/extension-hstore/codec-types';",
    );
    expect(dts).toContain(
      "import type { QueryOperationTypes as HstoreQueryOperationTypes } from '@internal/extension-hstore/operation-types';",
    );
    expect(dts).toContain(
      'export type QueryOperationTypes =\n  PgTargetQueryOps<CodecTypes> | HstoreQueryOperationTypes<CodecTypes>;',
    );
  });
});
