import { defineContract, sqlite3_38, sqliteDriver } from '@internal/sqlite/contract-builder';

export const contract = defineContract(
  { requiredCapabilities: [...sqlite3_38, ...sqliteDriver] },
  ({ field, model, type }) => ({
    models: {
      Invoice: model('Invoice', {
        fields: {
          id: field.column(type.Int()).id(),
          total: field.column(type.Decimal()),
          visits: field.column(type.IntegerNumber()),
        },
      }).sql({ table: 'invoice' }),
    },
  }),
);
