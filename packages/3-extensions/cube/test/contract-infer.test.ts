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
import cubeControl from '../src/exports/control';

function inferFrom(extensions: readonly (typeof cubeControl)[]) {
  const stack = createControlStack({
    family: sqlFamilyDescriptor,
    target: postgresTarget,
    adapter: postgresAdapter,
    extensions,
  });
  const cubeType = { text: 'cube', kind: undefined, schema: 'public', name: 'cube' };
  const tree = new PostgresDatabaseSchemaNode({
    namespaces: {
      public: new PostgresNamespaceSchemaNode({
        schemaName: 'public',
        tables: {
          place: new PostgresTableSchemaNode({
            name: 'place',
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
              position: {
                name: 'position',
                typeText: 'cube',
                nullable: false,
                reportedType: cubeType,
              },
              positions: {
                name: 'positions',
                typeText: 'cube',
                nullable: false,
                many: true,
                reportedType: cubeType,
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

describe('contract infer over a cube column', () => {
  it('prints cube.Cube when the pack is configured', async () => {
    const fields = flatPslModels(await inferFrom([cubeControl])())[0]?.fields ?? [];
    expect(
      fields.map((field) => ({
        name: field.name,
        path: field.typeConstructor?.path ?? [field.typeName],
        list: field.list,
      })),
    ).toEqual([
      { name: 'id', path: ['Int'], list: false },
      { name: 'position', path: ['cube', 'Cube'], list: false },
      { name: 'positions', path: ['cube', 'Cube'], list: true },
    ]);
  });

  it('fails and names each cube column when the pack is not configured', async () => {
    await expect(inferFrom([])()).rejects.toThrow(
      expect.objectContaining({
        code: 'CONTRACT.INFER_COLUMN_TYPE_UNCLAIMED',
        meta: { columns: ['public.place.position: cube', 'public.place.positions: cube[]'] },
      }),
    );
  });
});
