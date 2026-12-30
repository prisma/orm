import { coreHash, profileHash } from '@internal/contract/types';
import { SqlStorage, StorageTable } from '@internal/sql-contract/types';
import type { IndexColumn } from '@internal/sql-schema-ir/naming';
import { applicationDomainOf } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { contractToPostgresDatabaseSchemaNode } from '../../src/core/migrations/contract-to-postgres-database-schema-node';
import { type PostgresContract, PostgresSchema } from '../../src/core/postgres-schema';
import { postgresTypeLookups } from '../postgres-type-lookups';

function schemaIndexColumns(columns: readonly IndexColumn[]) {
  const table = new StorageTable({
    columns: {
      id: { dataType: 'pg/int4', codecId: 'pg/int4@1', nullable: false },
      price: { dataType: 'pg/int4', codecId: 'pg/int4@1', nullable: false },
    },
    primaryKey: { columns: ['id'] },
    foreignKeys: [],
    uniques: [],
    indexes: [
      {
        naming: { kind: 'exact', name: 'item_price_idx' },
        columns,
        where: undefined,
        unique: false,
        type: undefined,
        options: undefined,
      },
    ],
  });
  const contract: PostgresContract = {
    target: 'postgres',
    targetFamily: 'sql',
    profileHash: profileHash('index-columns'),
    storage: new SqlStorage({
      storageHash: coreHash('index-columns'),
      namespaces: {
        public: new PostgresSchema({ id: 'public', entries: { table: { item: table } } }),
      },
    }),
    roots: {},
    domain: applicationDomainOf({ models: {} }),
    requiredCapabilities: [],
    extensions: {},
    meta: {},
  };
  const root = contractToPostgresDatabaseSchemaNode(contract, {
    annotationNamespace: 'pg',
    dataTypeLookup: postgresTypeLookups.dataTypeLookup,
    codecLookup: postgresTypeLookups.codecLookup,
  });
  return root.namespaces['public']?.tables['item']?.indexes[0]?.columns;
}

describe('the schema node of an index with ordered columns', () => {
  it('drops a nulls that equals the default of its direction', () => {
    expect(schemaIndexColumns([{ name: 'price', direction: 'desc', nulls: 'first' }])).toEqual([
      { name: 'price', direction: 'desc' },
    ]);
  });

  it('turns a column left with only the default nulls into a bare name', () => {
    expect(schemaIndexColumns([{ name: 'price', nulls: 'last' }, 'id'])).toEqual(['price', 'id']);
  });

  it('keeps a nulls that differs from the default and an ascending direction as written', () => {
    expect(
      schemaIndexColumns([
        { name: 'price', direction: 'desc', nulls: 'last' },
        { name: 'id', direction: 'asc' },
      ]),
    ).toEqual([
      { name: 'price', direction: 'desc', nulls: 'last' },
      { name: 'id', direction: 'asc' },
    ]);
  });
});
