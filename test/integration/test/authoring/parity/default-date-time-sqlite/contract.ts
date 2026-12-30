import { integerNumberColumn } from '@internal/adapter-sqlite/column-types';
import { defineContract, sqlite3_38, sqliteDriver } from '@internal/sqlite/contract-builder';

export const contract = defineContract(
  { requiredCapabilities: [...sqlite3_38, ...sqliteDriver] },
  ({ field, model, type }) => ({
    models: {
      T: model('T', {
        fields: {
          id: field.column(integerNumberColumn).id(),
          instant: field.column(type.DateTime()).default(new Date('2024-01-01T00:00:00.500Z')),
        },
      }).sql({ table: 't' }),
    },
  }),
);
