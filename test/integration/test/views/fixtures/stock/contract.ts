import postgresAdapter from '@internal/adapter-postgres/control';
import pgvectorControl from '@internal/extension-pgvector/control';
import pgvector from '@internal/extension-pgvector/pack';
import sqlFamily from '@internal/family-sql/control';
import { createControlStack } from '@internal/framework-components/control';
import { postgres18, postgresDriver } from '@internal/postgres/config';
import { buildSqlContractFromDefinition } from '@internal/postgres/contract-builder';
import postgresTarget from '@internal/target-postgres/control';
import postgresPack from '@internal/target-postgres/pack';
import { postgresCreateNamespace } from '@internal/target-postgres/types';

const { codecLookup, dataTypes } = createControlStack({
  family: sqlFamily,
  target: postgresTarget,
  adapter: postgresAdapter,
  extensions: [pgvectorControl],
});

const text = { codecId: 'pg/text@1' } as const;
const int4 = { codecId: 'pg/int4@1' } as const;
const boolean = { codecId: 'pg/bool@1' } as const;

const required = <Descriptor>(
  fieldName: string,
  descriptor: Descriptor,
  columnName: string = fieldName,
) => ({ fieldName, columnName, descriptor, nullable: false });

const optional = <Descriptor>(
  fieldName: string,
  descriptor: Descriptor,
  columnName: string = fieldName,
) => ({ fieldName, columnName, descriptor, nullable: true });

/**
 * The two views of https://github.com/prisma/orm/issues/31367, and what they read. `StockMetadata` is a plain view with one row for each stock. `StockTotal` is a materialized view with a row for each stock and place, and states no unique key. `Place` is a view in one namespace and a table in the other.
 */
export const contract = buildSqlContractFromDefinition(
  {
    warnings: undefined,
    target: postgresPack,
    extensions: { pgvector },
    requiredCapabilities: [...postgres18, ...postgresDriver],
    createNamespace: postgresCreateNamespace,
    models: [
      {
        modelName: 'Stock',
        tableName: 'stock',
        fields: [required('id', text), required('name', text)],
        id: { columns: ['id'] },
        relations: [
          {
            fieldName: 'metadata',
            toModel: 'StockMetadata',
            toTable: 'stock_metadata',
            cardinality: '1:1',
            nullable: true,
            on: {
              parentTable: 'stock',
              parentColumns: ['id'],
              childTable: 'stock_metadata',
              childColumns: ['stock_id'],
            },
          },
          {
            fieldName: 'totals',
            toModel: 'StockTotal',
            toTable: 'stock_total',
            cardinality: '1:N',
            on: {
              parentTable: 'stock',
              parentColumns: ['id'],
              childTable: 'stock_total',
              childColumns: ['stock_id'],
            },
          },
          {
            fieldName: 'movements',
            toModel: 'Movement',
            toTable: 'movement',
            cardinality: '1:N',
            on: {
              parentTable: 'stock',
              parentColumns: ['id'],
              childTable: 'movement',
              childColumns: ['stock_id'],
            },
          },
        ],
      },
      {
        modelName: 'Movement',
        tableName: 'movement',
        fields: [
          required('id', int4),
          required('stockId', text, 'stock_id'),
          required('place', text),
          required('quantity', int4),
        ],
        id: { columns: ['id'] },
        relations: [
          {
            fieldName: 'metadata',
            toModel: 'StockMetadata',
            toTable: 'stock_metadata',
            cardinality: 'N:1',
            nullable: true,
            on: {
              parentTable: 'movement',
              parentColumns: ['stock_id'],
              childTable: 'stock_metadata',
              childColumns: ['stock_id'],
            },
          },
        ],
      },
      {
        modelName: 'Place',
        tableName: 'place',
        namespaceId: 'archive',
        fields: [required('id', int4), required('note', text)],
        id: { columns: ['id'] },
      },
    ],
    viewModels: [
      {
        modelName: 'Place',
        viewName: 'place',
        namespaceId: 'public',
        fields: [required('name', text)],
        uniqueKeys: [{ columns: ['name'] }],
      },
      {
        modelName: 'StockMetadata',
        viewName: 'stock_metadata',
        fields: [
          required('stockId', text, 'stock_id'),
          required('delivered', boolean),
          optional('embedding', { codecId: 'pg/vector@1', typeParams: { length: 3 } }),
        ],
        uniqueKeys: [{ columns: ['stock_id'] }],
        relations: [
          {
            fieldName: 'stock',
            toModel: 'Stock',
            toTable: 'stock',
            cardinality: 'N:1',
            nullable: true,
            on: {
              parentTable: 'stock_metadata',
              parentColumns: ['stock_id'],
              childTable: 'stock',
              childColumns: ['id'],
            },
          },
        ],
      },
      {
        modelName: 'StockTotal',
        viewName: 'stock_total',
        fields: [
          required('stockId', text, 'stock_id'),
          required('place', text),
          required('quantity', { codecId: 'pg/int8@1' }),
          optional('average', { codecId: 'pg/numeric@1' }),
        ],
        relations: [
          {
            fieldName: 'stock',
            toModel: 'Stock',
            toTable: 'stock',
            cardinality: 'N:1',
            nullable: true,
            on: {
              parentTable: 'stock_total',
              parentColumns: ['stock_id'],
              childTable: 'stock',
              childColumns: ['id'],
            },
          },
          {
            fieldName: 'metadata',
            toModel: 'StockMetadata',
            toTable: 'stock_metadata',
            cardinality: 'N:1',
            nullable: true,
            on: {
              parentTable: 'stock_total',
              parentColumns: ['stock_id'],
              childTable: 'stock_metadata',
              childColumns: ['stock_id'],
            },
          },
        ],
      },
    ],
  },
  codecLookup,
  dataTypes.lookup,
);
