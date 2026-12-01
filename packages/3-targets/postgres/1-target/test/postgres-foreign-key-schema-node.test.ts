import { SqlColumnIR } from '@internal/sql-schema-ir/types';
import { describe, expect, it } from 'vitest';
import { renameColumnInPostgresSchema } from '../src/core/migrations/working-schema';
import { PostgresDatabaseSchemaNode } from '../src/core/schema-ir/postgres-database-schema-node';
import { PostgresForeignKeySchemaNode } from '../src/core/schema-ir/postgres-foreign-key-schema-node';
import { PostgresNamespaceSchemaNode } from '../src/core/schema-ir/postgres-namespace-schema-node';
import { PostgresTableSchemaNode } from '../src/core/schema-ir/postgres-table-schema-node';

const key = {
  columns: ['tenant_id', 'parent_id'],
  referencedTable: 'parent',
  referencedColumns: ['tenant_id', 'id'],
  onDelete: 'setNull' as const,
};

describe('PostgreSQL foreign key delete columns', () => {
  it('distinguishes a partial delete action from one affecting the entire key', () => {
    const partial = new PostgresForeignKeySchemaNode({ ...key, onDeleteColumns: ['parent_id'] });
    const full = new PostgresForeignKeySchemaNode(key);
    expect(partial.isEqualTo(full)).toBe(false);
    expect(full.isEqualTo(partial)).toBe(false);
    expect(Object.isFrozen(partial)).toBe(true);
  });

  it('compares action columns as a set and recognizes an explicit full list', () => {
    const explicit = new PostgresForeignKeySchemaNode({
      ...key,
      onDeleteColumns: ['parent_id', 'tenant_id'],
    });
    expect(explicit.isEqualTo(new PostgresForeignKeySchemaNode(key))).toBe(true);
    expect(explicit.onDeleteColumns).toEqual(['tenant_id', 'parent_id']);
  });

  it.each([{ columns: [] }, { columns: ['missing'] }, { columns: ['parent_id', 'parent_id'] }])(
    'rejects an invalid subset %j',
    ({ columns }) => {
      expect(() => new PostgresForeignKeySchemaNode({ ...key, onDeleteColumns: columns })).toThrow(
        /nonempty, distinct subset/,
      );
    },
  );

  it('rejects a column list for an action other than SET NULL or SET DEFAULT', () => {
    expect(
      () =>
        new PostgresForeignKeySchemaNode({
          ...key,
          onDelete: 'cascade',
          onDeleteColumns: ['parent_id'],
        }),
    ).toThrow(/setNull or setDefault/);
  });

  it('renames action columns only when the source column is renamed', () => {
    const table = (name: string, foreignKeys: readonly PostgresForeignKeySchemaNode[] = []) =>
      new PostgresTableSchemaNode({
        name,
        columns: Object.fromEntries(
          key.columns.map((column) => [
            column,
            new SqlColumnIR({ name: column, typeText: 'int4', nullable: column === 'parent_id' }),
          ]),
        ),
        foreignKeys,
        indexes: [],
        uniques: [],
        rlsEnabled: false,
      });
    const foreignKey = new PostgresForeignKeySchemaNode({
      ...key,
      referencedColumns: key.columns,
      referencedSchema: 'public',
      onDeleteColumns: ['parent_id'],
    });
    const before = new PostgresDatabaseSchemaNode({
      namespaces: {
        public: new PostgresNamespaceSchemaNode({
          schemaName: 'public',
          tables: { parent: table('parent'), child: table('child', [foreignKey]) },
        }),
      },
      roles: [],
      extensions: undefined,
      existingSchemas: ['public'],
      pgVersion: '18',
    });
    const sourceRenamed = renameColumnInPostgresSchema(before, {
      schemaName: 'public',
      table: 'child',
      from: 'parent_id',
      to: 'source_parent_id',
    });
    const bothRenamed = renameColumnInPostgresSchema(sourceRenamed, {
      schemaName: 'public',
      table: 'parent',
      from: 'parent_id',
      to: 'target_parent_id',
    });
    expect(bothRenamed.namespaces['public']?.tables['child']?.foreignKeys[0]).toMatchObject({
      columns: ['tenant_id', 'source_parent_id'],
      referencedColumns: ['tenant_id', 'target_parent_id'],
      onDeleteColumns: ['source_parent_id'],
    });
    expect(foreignKey.onDeleteColumns).toEqual(['parent_id']);
  });
});
