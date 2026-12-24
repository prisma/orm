import { computeStorageHash } from '@internal/contract/hashing';
import { UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { type } from 'arktype';
import { describe, expect, it } from 'vitest';
import { viewEntityKind } from '../src/entity-kinds';
import { StorageColumn } from '../src/ir/storage-column';
import { StorageViewSchema } from '../src/ir/storage-entry-schemas';
import { StorageView } from '../src/ir/storage-view';
import { normalizeSqlStorage } from '../src/normal-form';
import { createTestSqlNamespace } from './test-support';

const stockId = { dataType: 'pg/text', codecId: 'pg/text@1', nullable: false };
const total = { dataType: 'pg/numeric', codecId: 'pg/numeric@1', nullable: true };
const view = {
  columns: { stockId, total },
  uniqueKeys: [{ columns: ['stockId'] }],
  control: 'external',
} as const;

describe('the stored view', () => {
  it.each([
    ['with a unique key', view],
    ['without unique keys', { columns: { stockId }, control: 'observed' }],
    [
      'with a list, type parameters and a value set',
      {
        columns: {
          tags: { ...stockId, many: { elementNullable: true } },
          price: { ...total, typeParams: { precision: 10, scale: 2 } },
          status: {
            ...stockId,
            valueSet: {
              plane: 'storage',
              namespaceId: 'public',
              entityKind: 'valueSet',
              entityName: 'Status',
            },
          },
        },
        control: 'external',
      },
    ],
  ])('accepts a view %s', (_, stored) => {
    expect(StorageViewSchema(stored)).not.toBeInstanceOf(type.errors);
  });

  it.each([
    ['no control policy', { columns: view.columns }, 'control must be'],
    ['the policy managed', { ...view, control: 'managed' }, 'control must be'],
    ['the policy tolerated', { ...view, control: 'tolerated' }, 'control must be'],
    [
      'a default on a column',
      { ...view, columns: { stockId: { ...stockId, default: { kind: 'literal', value: 'a' } } } },
      'columns.stockId.default must be removed',
    ],
    [
      'a policy on a column',
      { ...view, columns: { stockId: { ...stockId, control: 'external' } } },
      'columns.stockId.control must be removed',
    ],
    [
      'a primary key',
      { ...view, primaryKey: { columns: ['stockId'] } },
      'primaryKey must be removed',
    ],
    ['uniques', { ...view, uniques: [] }, 'uniques must be removed'],
    ['indexes', { ...view, indexes: [] }, 'indexes must be removed'],
    ['foreign keys', { ...view, foreignKeys: [] }, 'foreignKeys must be removed'],
    ['checks', { ...view, checks: [] }, 'checks must be removed'],
    [
      'a name on a unique key',
      { ...view, uniqueKeys: [{ columns: ['stockId'], name: 'key' }] },
      'uniqueKeys[0].name must be removed',
    ],
    ['a unique key without columns', { ...view, uniqueKeys: [{ columns: [] }] }, 'uniqueKeys[0]'],
  ])('refuses %s', (_, stored, message) => {
    const parsed = StorageViewSchema(stored);
    expect(parsed).toBeInstanceOf(type.errors);
    expect(String(parsed)).toContain(message);
  });

  it('is a StorageView of StorageColumns in memory, and is written as it was read', () => {
    const hydrated = viewEntityKind.construct(view);
    expect(hydrated).toBeInstanceOf(StorageView);
    expect(hydrated.columns['total']).toBeInstanceOf(StorageColumn);
    expect(JSON.parse(JSON.stringify(hydrated))).toEqual({
      ...view,
      columns: { stockId: { ...stockId, many: false }, total: { ...total, many: false } },
    });
  });

  it('leaves out an empty list of unique keys', () => {
    expect(
      new StorageView({ columns: {}, uniqueKeys: [], control: 'external' }),
    ).not.toHaveProperty('uniqueKeys');
  });

  it('is read under the kind "view" of its namespace', () => {
    const namespace = createTestSqlNamespace({
      id: UNBOUND_NAMESPACE_ID,
      entries: { table: {}, view: { stock_metadata: view } },
    });
    expect(namespace.entries.view?.['stock_metadata']).toBeInstanceOf(StorageView);
  });
});

const storageWith = (entries: Record<string, unknown>) => ({
  namespaces: { public: { id: 'public', entries: { table: {}, ...entries } } },
});

const normalView = (stored: unknown): unknown =>
  JSON.parse(JSON.stringify(normalizeSqlStorage(storageWith({ view: { v: stored } })))).namespaces
    .public.entries.view.v;

const hashOf = (entries: Record<string, unknown>) =>
  computeStorageHash({ storage: storageWith(entries), normalizeStorage: normalizeSqlStorage });

describe('the normal form of a view', () => {
  it('leaves out an empty list of unique keys, many: false and empty type parameters', () => {
    const stored = {
      columns: { stockId: { ...stockId, many: false, typeParams: {} } },
      uniqueKeys: [],
      control: 'external',
    };
    const normal = { columns: { stockId }, control: 'external' };
    expect(normalView(stored)).toEqual(normal);
    expect(hashOf({ view: { v: stored } })).toBe(hashOf({ view: { v: normal } }));
  });

  it('orders the columns of each unique key, and then the keys by content', () => {
    const stored = {
      ...view,
      uniqueKeys: [{ columns: ['total', 'stockId'] }, { columns: ['stockId'] }],
    };
    expect(normalView(stored)).toEqual({
      ...view,
      uniqueKeys: [{ columns: ['stockId', 'total'] }, { columns: ['stockId'] }],
    });
  });

  it('gives one hash whatever the order of the columns in a unique key', () => {
    const keyOn = (columns: readonly string[]) =>
      hashOf({ view: { v: { ...view, uniqueKeys: [{ columns }] } } });
    expect(keyOn(['total', 'stockId'])).toBe(keyOn(['stockId', 'total']));
  });

  it('keeps the control policy and stated type parameters', () => {
    const stored = {
      columns: { total: { ...total, typeParams: { precision: 10 } } },
      control: 'external',
    };
    expect(normalView(stored)).toEqual(stored);
  });

  it('leaves out an empty view slot', () => {
    expect(hashOf({ view: {} })).toBe(hashOf({}));
  });

  it('gives another hash when the keys, the policy or a column of a view change', () => {
    const variants = [
      view,
      { ...view, uniqueKeys: [] },
      { ...view, control: 'observed' },
      { ...view, columns: { stockId, total: { ...total, nullable: false } } },
    ];
    expect(new Set(variants.map((stored) => hashOf({ view: { v: stored } }))).size).toBe(4);
  });
});
