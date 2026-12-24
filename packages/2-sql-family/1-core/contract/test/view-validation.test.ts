import { crossRef } from '@internal/contract/types';
import { describe, expect, it } from 'vitest';
import { validateSqlContractFully, validateSqlFieldsAndVariantStorage } from '../src/validators';
import { contractWithView, idModel, int4, tableOf } from './view-contract';

const refusal = (message: string) =>
  expect.objectContaining({
    code: 'CONTRACT.VALIDATION_FAILED',
    message: expect.stringContaining(message),
  });

const manyToManyThrough = (table: string, childColumns: readonly string[]) => ({
  cardinality: 'N:M',
  through: {
    table,
    namespaceId: 'public',
    parentColumns: ['stock_id'],
    childColumns,
    targetColumns: ['id'],
  },
});

describe('a contract with a model read from a view', () => {
  it('is valid, with relations both ways', () => {
    const contract = validateSqlContractFully(contractWithView());
    expect(() => validateSqlFieldsAndVariantStorage(contract)).not.toThrow();
  });

  it('is valid with a many-to-many relation from the view, whose column states no type parameters', () => {
    const contract = contractWithView({
      tables: {
        stock_tag: tableOf({ stock_id: { ...int4, typeParams: { width: 4 } }, tag_id: int4 }),
        tag: { ...tableOf({ id: int4 }), primaryKey: { columns: ['id'] } },
      },
      models: { Tag: idModel('tag') },
      metadata: {
        relations: {
          tags: {
            to: crossRef('Tag', 'public'),
            on: { localFields: ['stockId'], targetFields: ['stock_id'] },
            ...manyToManyThrough('stock_tag', ['tag_id']),
          },
        },
      },
    });
    expect(() => validateSqlContractFully(contract)).not.toThrow();
  });
});

describe('what a contract with a view may not hold', () => {
  it.each([
    [
      'a model whose view the storage does not declare',
      { entries: { view: {} } },
      'Model "public:Metadata" references non-existent view "public.stock_metadata"',
    ],
    [
      'a field on a column the view does not have',
      { view: { columns: { stock_id: int4 } } },
      'field "total" references non-existent column "total" in view "stock_metadata"',
    ],
    [
      'a unique key on a column the view does not have',
      { view: { uniqueKeys: [{ columns: ['id'] }] } },
      'view "stock_metadata" unique key references non-existent column "id"',
    ],
    [
      'the same unique key twice',
      { view: { uniqueKeys: [{ columns: ['stock_id'] }, { columns: ['stock_id'] }] } },
      'view "stock_metadata": duplicate unique key on columns [stock_id]',
    ],
    [
      'two unique keys on the same columns in another order',
      {
        view: {
          uniqueKeys: [{ columns: ['stock_id', 'total'] }, { columns: ['total', 'stock_id'] }],
        },
      },
      'view "stock_metadata": duplicate unique key on columns [total, stock_id]',
    ],
    [
      'a unique key that repeats a column',
      { view: { uniqueKeys: [{ columns: ['stock_id', 'stock_id'] }] } },
      'view "stock_metadata": unique key contains duplicate column "stock_id"',
    ],
    [
      'a table with the name of the view',
      { tables: { stock_metadata: tableOf({ stock_id: int4 }) } },
      'Namespace "public" has a table and a view named "stock_metadata"',
    ],
    [
      'a foreign key to the view',
      {
        tables: {
          movement: tableOf(
            { stock_id: int4 },
            {
              foreignKeys: [
                {
                  source: { namespaceId: 'public', tableName: 'movement', columns: ['stock_id'] },
                  target: {
                    namespaceId: 'public',
                    tableName: 'stock_metadata',
                    columns: ['stock_id'],
                  },
                },
              ],
            },
          ),
        },
      },
      'references view "public.stock_metadata"; a foreign key can only reference a table',
    ],
    [
      'a many-to-many relation through the view',
      {
        stockRelations: {
          others: {
            to: crossRef('Stock', 'public'),
            on: { localFields: ['id'], targetFields: ['stock_id'] },
            ...manyToManyThrough('stock_metadata', ['total']),
          },
        },
      },
      'goes through "public.stock_metadata", which is a view',
    ],
    [
      'a default the client applies when it writes the view',
      {
        execution: {
          executionHash: 'test',
          mutations: {
            defaults: [
              {
                ref: { namespace: 'public', entry: 'stock_metadata', field: 'stock_id' },
                onCreate: { kind: 'generator', id: 'uuidv4' },
              },
            ],
          },
        },
      },
      'targets view "public.stock_metadata"; a view is not written',
    ],
    [
      'a model read from it that has a discriminator',
      {
        metadata: {
          discriminator: { field: 'total' },
          variants: { a: crossRef('Variant', 'public') },
        },
        models: { Variant: { ...idModel('stock'), base: crossRef('Metadata', 'public') } },
      },
      'Model "public:Metadata" is read from a view and has "discriminator"',
    ],
  ])('refuses %s', (_, overrides, message) => {
    expect(() => validateSqlContractFully(contractWithView(overrides))).toThrow(refusal(message));
  });

  it('refuses a model whose storage names both a table and a view, or neither', () => {
    const both = contractWithView();
    both.domain.namespaces.public.models.Metadata.storage.table = 'stock';
    expect(() => validateSqlContractFully(both)).toThrow(refusal('must be removed'));

    const neither = contractWithView();
    delete neither.domain.namespaces.public.models.Metadata.storage.view;
    expect(() => validateSqlContractFully(neither)).toThrow(refusal('(was missing)'));
  });

  it('refuses a field whose type is not that of its column in the view', () => {
    const contract = contractWithView();
    contract.domain.namespaces.public.models.Metadata.fields.total.type.codecId = 'pg/text@1';
    const validated = validateSqlContractFully(contract);
    expect(() => validateSqlFieldsAndVariantStorage(validated)).toThrow(
      refusal('its column "total" of view "public.stock_metadata" has type'),
    );
  });
});
