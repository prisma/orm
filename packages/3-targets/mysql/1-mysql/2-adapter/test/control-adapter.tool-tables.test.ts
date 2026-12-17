import { describe, expect, it } from 'vitest';
import { createAdapter, recordingDriver } from './helpers';

function driverWithTables(tables: readonly string[]) {
  return recordingDriver((sql) => {
    if (sql.includes('information_schema.TABLES')) {
      return tables.map((table_name) => ({ table_name }));
    }
    if (sql.includes('information_schema.COLUMNS')) {
      return tables.map((table_name) => ({
        table_name,
        column_name: 'id',
        ordinal_position: '1',
        column_default: null,
        is_nullable: 'NO',
        column_type: 'int',
        extra: '',
      }));
    }
    if (sql === 'SELECT VERSION() AS version') return [{ version: '8.4.0' }];
    return [];
  });
}

function contractDeclaringTables(tablesByNamespace: Record<string, readonly string[]>): unknown {
  return {
    storage: {
      namespaces: Object.fromEntries(
        Object.entries(tablesByNamespace).map(([namespaceId, tables]) => [
          namespaceId,
          { entries: { table: Object.fromEntries(tables.map((name) => [name, {}])) } },
        ]),
      ),
    },
  };
}

describe('MysqlControlAdapter introspection of migration tool tables', () => {
  it('leaves out _prisma_migrations when no contract is given', async () => {
    const schema = await createAdapter().introspect(
      driverWithTables(['_prisma_migrations', 'user']),
    );

    expect(Object.keys(schema.tables)).toEqual(['user']);
  });

  it('leaves out _prisma_migrations when the contract does not declare it', async () => {
    const schema = await createAdapter().introspect(
      driverWithTables(['_prisma_migrations', 'user']),
      contractDeclaringTables({ app: ['user'] }),
    );

    expect(Object.keys(schema.tables)).toEqual(['user']);
  });

  it('keeps _prisma_migrations when the contract declares a table of that name', async () => {
    const schema = await createAdapter().introspect(
      driverWithTables(['_prisma_migrations', 'user']),
      contractDeclaringTables({ app: ['_prisma_migrations', 'user'] }),
    );

    expect(Object.keys(schema.tables)).toEqual(['_prisma_migrations', 'user']);
  });
});
