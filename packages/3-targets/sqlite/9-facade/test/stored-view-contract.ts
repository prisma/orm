import type { Contract } from '@internal/contract/types';
import { createDataTypeLookup } from '@internal/framework-components/codec';
import type { SqlStorage } from '@internal/sql-contract/types';
import { buildSqlContractFromDefinition } from '@internal/sql-contract-ts/contract-builder';
import { createSqliteBuiltinCodecLookup } from '@internal/target-sqlite/codecs';
import { sqliteDataTypes } from '@internal/target-sqlite/data-types';
import sqlitePack from '@internal/target-sqlite/pack';
import type { sqliteCreateNamespace } from '@internal/target-sqlite/types';
import { SqliteDatabase } from '../../1-target/src/core/sqlite-unbound-database';
import { enumType, member } from '../src/exports/contract-builder';

const integer = { codecId: 'sqlite/integer@1' } as const;
const text = { codecId: 'sqlite/text@1' } as const;
const Region = enumType('Region', text, member('North', 'north'), member('South', 'south'));

/** The SQLite target refuses views until it can verify them, in the factory that makes its namespace. This builds what the target will store, with the namespace class behind that factory. */
const unrefused: typeof sqliteCreateNamespace = (input) => new SqliteDatabase(input);

/** A contract with a view. */
export const contractWithView = (
  createNamespace: typeof sqliteCreateNamespace = unrefused,
): Contract<SqlStorage> =>
  buildSqlContractFromDefinition(
    {
      warnings: undefined,
      target: sqlitePack,
      createNamespace,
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
