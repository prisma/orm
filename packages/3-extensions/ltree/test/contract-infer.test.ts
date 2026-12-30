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
import ltreeControl from '../src/exports/control';

function inferFrom(extensions: readonly (typeof ltreeControl)[]) {
  const stack = createControlStack({
    family: sqlFamilyDescriptor,
    target: postgresTarget,
    adapter: postgresAdapter,
    extensions,
  });
  const ltree = { text: 'ltree', kind: undefined, schema: 'public', name: 'ltree' };
  const tree = new PostgresDatabaseSchemaNode({
    namespaces: {
      public: new PostgresNamespaceSchemaNode({
        schemaName: 'public',
        tables: {
          category: new PostgresTableSchemaNode({
            name: 'category',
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
              path: { name: 'path', typeText: 'ltree', nullable: false, reportedType: ltree },
              paths: {
                name: 'paths',
                typeText: 'ltree',
                nullable: false,
                many: true,
                reportedType: ltree,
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

describe('contract infer over an ltree column', () => {
  it('prints ltree.Ltree when the pack is configured', async () => {
    const fields = flatPslModels(await inferFrom([ltreeControl])())[0]?.fields ?? [];
    expect(
      fields.map((field) => ({
        name: field.name,
        path: field.typeConstructor?.path ?? [field.typeName],
        list: field.list,
      })),
    ).toEqual([
      { name: 'id', path: ['Int'], list: false },
      { name: 'path', path: ['ltree', 'Ltree'], list: false },
      { name: 'paths', path: ['ltree', 'Ltree'], list: true },
    ]);
  });

  it('fails and names each ltree column when the pack is not configured', async () => {
    await expect(inferFrom([])()).rejects.toThrow(
      expect.objectContaining({
        code: 'CONTRACT.INFER_COLUMN_TYPE_UNCLAIMED',
        meta: { columns: ['public.category.path: ltree', 'public.category.paths: ltree[]'] },
      }),
    );
  });
});
