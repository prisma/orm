import { SqlSchemaIR } from '@internal/sql-schema-ir/types';
import { describe, expect, it } from 'vitest';
import {
  sqliteActualSchema,
  sqliteContractToSchema,
} from '../../src/core/migrations/diff-database-schema';
import { renameTableInSqliteSchema } from '../../src/core/migrations/working-schema';
import { sqliteTestTypes } from '../sqlite-test-types';
import { contractOf } from './rename-table-fixtures';

const introspected = new SqlSchemaIR({
  tables: sqliteContractToSchema(contractOf('userProfile', {}, 'from'), sqliteTestTypes).tables,
  databaseVersionText: '3.45.1',
});

describe('the trees SQLite rebuilds from an introspected one keep the version the database reported', () => {
  it('the actual schema a plan starts from, built from the tree or its plain data', () => {
    expect([
      sqliteActualSchema(introspected).databaseVersionText,
      sqliteActualSchema({ tables: {}, databaseVersionText: '3.45.1' } as never)
        .databaseVersionText,
    ]).toEqual(['3.45.1', '3.45.1']);
  });

  it('the working schema after a rename', () => {
    expect(
      renameTableInSqliteSchema(introspected, { from: 'userProfile', to: 'UserProfile' })
        .databaseVersionText,
    ).toBe('3.45.1');
  });
});
