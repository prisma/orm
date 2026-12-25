import { coreHash } from '@internal/contract/types';
import { describe, expect, it } from 'vitest';
import { SqlStorage } from '../src/ir/sql-storage';
import { StorageTable } from '../src/ir/storage-table';
import { StorageView } from '../src/ir/storage-view';
import {
  modelSourceNamed,
  modelSourceOf,
  modelSources,
  onlyModelSourceNamed,
} from '../src/model-source';
import { createTestSqlNamespace } from './test-support';
import { int4 } from './view-contract';

const stock = new StorageTable({
  columns: { id: int4 },
  primaryKey: { columns: ['id'] },
  uniques: [],
  indexes: [],
  foreignKeys: [],
});
const totals = new StorageView({ columns: { stock_id: int4 }, control: 'external' });

const storage = new SqlStorage({
  storageHash: coreHash('test'),
  namespaces: {
    public: createTestSqlNamespace({
      id: 'public',
      entries: { table: { stock }, view: { totals } },
    }),
    archive: createTestSqlNamespace({ id: 'archive', entries: { table: { totals: stock } } }),
  },
});

const stockTable = {
  entityKind: 'table',
  namespaceId: 'public',
  name: 'stock',
  columns: stock.columns,
  table: stock,
};
const totalsView = {
  entityKind: 'view',
  namespaceId: 'public',
  name: 'totals',
  columns: totals.columns,
  view: totals,
};
const archivedTotals = { ...stockTable, namespaceId: 'archive', name: 'totals' };

describe('what a model can be read from', () => {
  it('is every table and view of the storage', () => {
    expect(modelSources(storage)).toEqual([stockTable, totalsView, archivedTotals]);
  });

  it('is found by name in its namespace, whatever its kind', () => {
    expect(modelSourceNamed(storage, 'public', 'stock')).toEqual(stockTable);
    expect(modelSourceNamed(storage, 'public', 'totals')).toEqual(totalsView);
    expect(modelSourceNamed(storage, 'archive', 'totals')).toEqual(archivedTotals);
    expect(modelSourceNamed(storage, 'archive', 'stock')).toBeUndefined();
    expect(modelSourceNamed(storage, 'missing', 'stock')).toBeUndefined();
    expect(modelSourceNamed(storage, 'public', 'constructor')).toBeUndefined();
  });

  it('is found by name alone when one namespace has it', () => {
    expect(onlyModelSourceNamed(storage, 'stock')).toEqual(stockTable);
    expect(onlyModelSourceNamed(storage, 'missing')).toBeUndefined();
  });

  it('is ambiguous when a table and a view of two namespaces share the name', () => {
    expect(() => onlyModelSourceNamed(storage, 'totals')).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.TABLE_AMBIGUOUS',
        message:
          'Storage table or view "totals" is ambiguous across namespaces [archive, public]; qualify it with a namespace coordinate.',
        meta: { tableName: 'totals', candidates: ['archive', 'public'] },
      }),
    );
  });

  it('is what the storage of the model names, of the kind it names', () => {
    const fields = {};
    expect(modelSourceOf(storage, { view: 'totals', namespaceId: 'public', fields })).toEqual(
      totalsView,
    );
    expect(modelSourceOf(storage, { table: 'stock', namespaceId: 'public', fields })).toEqual(
      stockTable,
    );
    expect(
      modelSourceOf(storage, { table: 'totals', namespaceId: 'public', fields }),
    ).toBeUndefined();
  });
});
