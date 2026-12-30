import { fileURLToPath } from 'node:url';
import postgresAdapter from '@internal/adapter-postgres/control';
import postgresDriver from '@internal/driver-postgres/control';
import sqlFamily from '@internal/family-sql/control';
import { createControlStack } from '@internal/framework-components/control';
import {
  postgres18,
  postgresDriver as postgresDriverCapabilities,
} from '@internal/postgres/config';
import { prisma7Contract } from '@internal/sql-contract-prisma7/provider';
import postgresTarget from '@internal/target-postgres/control';
import { prisma7PostgresBinding } from '@internal/target-postgres/prisma7-binding';
import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { describe, expect, it } from 'vitest';
import hstore from '../src/exports/control';

const serializer = new PostgresContractSerializer();
type SqlContract = Parameters<typeof serializer.serializeContract>[0];

const schemaPath = fileURLToPath(new URL('./fixtures/prisma7/schema.prisma', import.meta.url));

async function load(composed: readonly (typeof hstore)[]) {
  const stack = createControlStack({
    family: sqlFamily,
    target: postgresTarget,
    adapter: postgresAdapter,
    driver: postgresDriver,
    extensions: composed,
  });
  const loaded = await prisma7Contract(schemaPath, {
    binding: prisma7PostgresBinding,
    requiredCapabilities: [...postgres18, ...postgresDriverCapabilities],
  }).source.load({
    composedExtensions: stack.extensions.map((extension) => extension.id),
    defaultNamespaceId: stack.target.defaultNamespaceId,
    composedExtensionContracts: stack.extensionContracts,
    authoringContributions: stack.authoringContributions,
    codecLookup: stack.codecLookup,
    dataTypes: stack.dataTypes,
    controlMutationDefaults: stack.controlMutationDefaults,
    generatorFunctions: stack.generatorFunctions,
    resolvedInputs: [schemaPath],
  });
  if (!loaded.ok) expect.unreachable(JSON.stringify(loaded.failure, null, 2));
  return JSON.parse(JSON.stringify(serializer.serializeContract(loaded.value as SqlContract)));
}

describe('a Prisma 7 schema with an Unsupported("hstore") field', () => {
  it('declares the extension and keeps the column and its GIN index, with no field for the column', async () => {
    const json = await load([hstore]);

    expect({
      extension: json.storage.namespaces.unbound.entries.extension,
      column: json.storage.namespaces.public.entries.table.Product.columns.attributes,
      indexes: json.storage.namespaces.public.entries.table.Product.indexes,
      fields: Object.keys(json.domain.namespaces.public.models.Product.fields),
    }).toEqual({
      extension: { hstore: { kind: 'extension', name: 'hstore' } },
      column: {
        codecId: 'sql/raw@1',
        dataType: 'sql/raw',
        many: false,
        nullable: false,
        typeParams: { sql: 'hstore' },
      },
      indexes: [
        {
          columns: ['attributes'],
          name: 'Product_attributes_idx',
          options: {},
          type: 'gin',
          unique: false,
        },
      ],
      fields: ['id', 'name'],
    });
  });

  it('reads the same storage without the pack composed, since Prisma 7 had no hstore type', async () => {
    expect((await load([])).storage).toEqual((await load([hstore])).storage);
  });
});
