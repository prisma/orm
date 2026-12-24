import { postgres18, postgresDriver } from '@internal/postgres/config';
import {
  buildSqlContractFromDefinition,
  enumType,
  member,
  nativeEnum,
  pg,
} from '@internal/postgres/contract-builder';
import postgresPack from '@internal/target-postgres/pack';
import { postgresCreateNamespace } from '@internal/target-postgres/types';
import { postgresTypeLookups } from '../../../postgres-type-lookups';

const int4 = { codecId: 'pg/int4@1' } as const;
const text = { codecId: 'pg/text@1' } as const;

const Region = enumType('Region', text, member('North', 'north'), member('South', 'south'));
const OrderState = nativeEnum('OrderState', 'open', 'paid').map('order_state');

/** `Totals` is read from a view that sums the orders of each customer. */
export const contract = buildSqlContractFromDefinition(
  {
    warnings: undefined,
    target: postgresPack,
    requiredCapabilities: [...postgres18, ...postgresDriver],
    createNamespace: postgresCreateNamespace,
    enums: { Region },
    valueObjects: [
      { name: 'Address', fields: [{ fieldName: 'city', descriptor: text, nullable: false }] },
    ],
    models: [
      {
        modelName: 'Customer',
        tableName: 'customer',
        fields: [
          { fieldName: 'id', columnName: 'id', descriptor: int4, nullable: false },
          {
            fieldName: 'region',
            columnName: 'region',
            descriptor: text,
            nullable: false,
            enumTypeHandle: Region,
          },
        ],
        id: { columns: ['id'] },
        relations: [
          {
            fieldName: 'totals',
            toModel: 'Totals',
            toTable: 'customer_totals',
            cardinality: '1:1',
            nullable: true,
            on: {
              parentTable: 'customer',
              parentColumns: ['id'],
              childTable: 'customer_totals',
              childColumns: ['customer_id'],
            },
          },
        ],
      },
    ],
    viewModels: [
      {
        modelName: 'Totals',
        viewName: 'customer_totals',
        fields: [
          { fieldName: 'customerId', columnName: 'customer_id', descriptor: int4, nullable: false },
          {
            fieldName: 'orders',
            columnName: 'orders',
            descriptor: { codecId: 'pg/int8@1' },
            nullable: false,
          },
          {
            fieldName: 'spent',
            columnName: 'spent',
            descriptor: { codecId: 'pg/numeric@1' },
            nullable: true,
          },
          {
            fieldName: 'average',
            columnName: 'average',
            descriptor: { codecId: 'pg/numeric@1', typeParams: { precision: 10, scale: 2 } },
            nullable: true,
          },
          {
            fieldName: 'region',
            columnName: 'region',
            descriptor: text,
            nullable: false,
            enumTypeHandle: Region,
          },
          {
            fieldName: 'lastState',
            columnName: 'last_state',
            descriptor: pg.enum(OrderState),
            nullable: true,
          },
          {
            fieldName: 'address',
            columnName: 'address',
            valueObjectName: 'Address',
            descriptor: { codecId: 'pg/jsonb@1' },
            nullable: true,
          },
          {
            fieldName: 'products',
            columnName: 'products',
            descriptor: text,
            nullable: false,
            many: true,
            elementNullable: true,
          },
        ],
        uniqueKeys: [{ columns: ['region', 'customer_id'] }, { columns: ['customer_id'] }],
        relations: [
          {
            fieldName: 'customer',
            toModel: 'Customer',
            toTable: 'customer',
            cardinality: 'N:1',
            nullable: true,
            on: {
              parentTable: 'customer_totals',
              parentColumns: ['customer_id'],
              childTable: 'customer',
              childColumns: ['id'],
            },
          },
        ],
      },
    ],
  },
  postgresTypeLookups.codecLookup,
  postgresTypeLookups.dataTypeLookup,
);
