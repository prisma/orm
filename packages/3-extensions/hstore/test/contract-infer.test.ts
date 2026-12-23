import postgresAdapter from '@internal/adapter-postgres/control';
import sqlFamilyDescriptor from '@internal/family-sql/control';
import { createControlStack } from '@internal/framework-components/control';
import { flatPslModels } from '@internal/framework-components/psl-ast';
import postgresTarget from '@internal/target-postgres/control';
import {
  PostgresDatabaseSchemaNode,
  PostgresNamespaceSchemaNode,
  PostgresTableSchemaNode,
} from '@internal/target-postgres/types';
import { describe, expect, it } from 'vitest';
import hstoreControl from '../src/exports/control';

function inferFrom(extensions: readonly (typeof hstoreControl)[]) {
  const stack = createControlStack({
    family: sqlFamilyDescriptor,
    target: postgresTarget,
    adapter: postgresAdapter,
    extensions,
  });
  const hstore = { text: 'hstore', kind: undefined, schema: 'public', name: 'hstore' };
  const tree = new PostgresDatabaseSchemaNode({
    namespaces: {
      public: new PostgresNamespaceSchemaNode({
        schemaName: 'public',
        tables: {
          product: new PostgresTableSchemaNode({
            name: 'product',
            columns: {
              id: {
                name: 'id',
                typeText: 'int4',
                nullable: false,
                reportedType: {
                  text: 'integer',
                  kind: undefined,
                  schema: 'pg_catalog',
                  name: 'int4',
                },
              },
              attributes: {
                name: 'attributes',
                typeText: 'hstore',
                nullable: false,
                reportedType: hstore,
              },
              history: {
                name: 'history',
                typeText: 'hstore',
                nullable: false,
                many: true,
                reportedType: hstore,
              },
            },
            primaryKey: { columns: ['id'] },
            foreignKeys: [],
            uniques: [],
            indexes: [],
            rlsEnabled: false,
          }),
        },
        nativeEnums: [],
      }),
    },
    roles: [],
    extensions: undefined,
    existingSchemas: ['public'],
    serverVersionNumber: undefined,
  });
  return () => sqlFamilyDescriptor.create(stack).inferPslContract(tree);
}

describe('contract infer over an hstore column', () => {
  it('prints hstore.Hstore when the pack is configured', async () => {
    const fields = flatPslModels(await inferFrom([hstoreControl])())[0]?.fields ?? [];
    expect(
      fields.map((field) => ({
        name: field.name,
        path: field.typeConstructor?.path ?? [field.typeName],
        list: field.list,
      })),
    ).toEqual([
      { name: 'id', path: ['Int'], list: false },
      { name: 'attributes', path: ['hstore', 'Hstore'], list: false },
      { name: 'history', path: ['hstore', 'Hstore'], list: true },
    ]);
  });

  it('fails and names each hstore column when the pack is not configured', async () => {
    await expect(inferFrom([])()).rejects.toThrow(
      expect.objectContaining({
        code: 'CONTRACT.INFER_COLUMN_TYPE_UNCLAIMED',
        meta: {
          columns: ['public.product.attributes: hstore', 'public.product.history: hstore[]'],
        },
      }),
    );
  });
});
