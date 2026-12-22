import { fileURLToPath } from 'node:url';
import postgresAdapter from '@internal/adapter-postgres/control';
import postgresDriver from '@internal/driver-postgres/control';
import sqlFamily from '@internal/family-sql/control';
import { createControlStack } from '@internal/framework-components/control';
import { capabilityMixins } from '@internal/postgres/config';
import { prismaContract } from '@internal/sql-contract-psl/provider';
import postgresTarget from '@internal/target-postgres/control';
import postgresPack from '@internal/target-postgres/pack';
import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { postgresCreateNamespace } from '@internal/target-postgres/types';
import { describe, expect, it } from 'vitest';
import unaccent from '../src/exports/control';
import { personContract } from './fixtures/contract';

const schemaPath = fileURLToPath(new URL('./fixtures/schema.prisma', import.meta.url));
const serializer = new PostgresContractSerializer();
type SqlContract = Parameters<typeof serializer.serializeContract>[0];

describe('the PSL schema in the README', () => {
  it('builds the storage the TypeScript contract builds, which writes the empty options PSL leaves out', async () => {
    const stack = createControlStack({
      family: sqlFamily,
      target: postgresTarget,
      adapter: postgresAdapter,
      driver: postgresDriver,
      extensions: [unaccent],
    });
    const loaded = await prismaContract(schemaPath, {
      capabilityMixins,
      target: postgresPack,
      createNamespace: postgresCreateNamespace,
    }).source.load({
      composedExtensions: [unaccent.id],
      defaultNamespaceId: stack.target.defaultNamespaceId,
      composedExtensionContracts: new Map(),
      authoringContributions: stack.authoringContributions,
      codecLookup: stack.codecLookup,
      dataTypes: stack.dataTypes,
      controlMutationDefaults: stack.controlMutationDefaults,
      generatorFunctions: stack.generatorFunctions,
      resolvedInputs: [schemaPath],
    });
    if (!loaded.ok) expect.unreachable(JSON.stringify(loaded.failure, null, 2));
    const storage = (built: SqlContract) =>
      JSON.stringify(serializer.serializeContract(built)['storage']).replaceAll(
        ',"options":{}',
        '',
      );

    expect(storage(loaded.value as SqlContract)).toEqual(
      storage(personContract({ extension: true, trigram: true, unaccentIndex: true })),
    );
  });
});
