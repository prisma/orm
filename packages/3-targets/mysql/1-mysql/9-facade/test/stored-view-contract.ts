import type { Contract } from '@internal/contract/types';
import { createDataTypeLookup } from '@internal/framework-components/codec';
import type { TargetPackRef } from '@internal/framework-components/components';
import type { SqlStorage } from '@internal/sql-contract/types';
import { buildSqlContractFromDefinition } from '@internal/sql-contract-ts/contract-builder';
import { createMysqlBuiltinCodecLookup } from '@internal/target-mysql/codecs';
import { mysqlDataTypes } from '@internal/target-mysql/data-types';
import { mysqlCreateNamespace } from '@internal/target-mysql/types';
import { enumType, member } from '../src/exports/contract-builder';

const nativeEnum = { codecId: 'mysql/enum@1' } as const;
const Region = enumType('Region', nativeEnum, member('North', 'north'), member('South', 'south'));

/** A contract with a view, whose column `name` is a varchar with `nameTypeParams`. */
export const contractWithView = (
  target: TargetPackRef<'sql', string>,
  nameTypeParams: Record<string, unknown> = { length: 100 },
): Contract<SqlStorage> =>
  buildSqlContractFromDefinition(
    {
      warnings: undefined,
      target,
      createNamespace: mysqlCreateNamespace,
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
              descriptor: { codecId: 'mysql/int@1' },
              nullable: false,
            },
            {
              fieldName: 'name',
              columnName: 'name',
              descriptor: { codecId: 'sql/varchar@1', typeParams: nameTypeParams },
              nullable: false,
            },
            {
              fieldName: 'orders',
              columnName: 'orders',
              descriptor: { codecId: 'mysql/bigint@1' },
              nullable: false,
            },
            {
              fieldName: 'spent',
              columnName: 'spent',
              descriptor: { codecId: 'mysql/decimal@1' },
              nullable: true,
            },
            {
              fieldName: 'lastOrder',
              columnName: 'last_order',
              descriptor: { codecId: 'mysql/datetime@1' },
              nullable: true,
            },
            {
              fieldName: 'region',
              columnName: 'region',
              descriptor: nativeEnum,
              nullable: false,
              enumTypeHandle: Region,
            },
          ],
          uniqueKeys: [{ columns: ['customer_id'] }],
        },
      ],
    },
    createMysqlBuiltinCodecLookup(),
    createDataTypeLookup(mysqlDataTypes),
  );
