import type { Contract } from '@internal/contract/types';
import { createDataTypeLookup } from '@internal/framework-components/codec';
import type { SqlStorage } from '@internal/sql-contract/types';
import { buildSqlContractFromDefinition } from '@internal/sql-contract-ts/contract-builder';
import { createSqliteBuiltinCodecLookup } from '@internal/target-sqlite/codecs';
import { sqliteDataTypes } from '@internal/target-sqlite/data-types';
import sqlitePack from '@internal/target-sqlite/pack';
import { sqliteCreateNamespace } from '@internal/target-sqlite/types';
import { enumType, member } from '../src/exports/contract-builder';

const integer = { codecId: 'sqlite/integer@1' } as const;
const text = { codecId: 'sqlite/text@1' } as const;
const Region = enumType('Region', text, member('North', 'north'), member('South', 'south'));

/** A contract with a view. */
export const contractWithView = (): Contract<SqlStorage> =>
  buildSqlContractFromDefinition(
    {
      warnings: undefined,
      target: sqlitePack,
      createNamespace: sqliteCreateNamespace,
      enums: { Region },
      models: [],
      viewModels: [
        {
          modelName: 'Totals',
          viewName: 'customer_totals',
          fields: [
            {
              fieldName: 'customerId',
              columnName: 'customer_id',
              descriptor: integer,
              nullable: false,
            },
            {
              fieldName: 'orders',
              columnName: 'orders',
              descriptor: { codecId: 'sqlite/bigint@1' },
              nullable: false,
            },
            {
              fieldName: 'spent',
              columnName: 'spent',
              descriptor: { codecId: 'sqlite/decimal@1' },
              nullable: true,
            },
            {
              fieldName: 'region',
              columnName: 'region',
              descriptor: text,
              nullable: false,
              enumTypeHandle: Region,
            },
          ],
          uniqueKeys: [{ columns: ['customer_id'] }],
        },
      ],
    },
    createSqliteBuiltinCodecLookup(),
    createDataTypeLookup(sqliteDataTypes),
  );
