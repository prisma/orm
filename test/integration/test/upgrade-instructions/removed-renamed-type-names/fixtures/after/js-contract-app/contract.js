import { defineContract, sqlite3_38, sqliteDriver } from '@prisma/orm-sqlite/contract-builder';

export const contract = defineContract(
  { requiredCapabilities: [...sqlite3_38, ...sqliteDriver] },
  ({ field, model, type }) => ({
    models: {
      Reading: model('Reading', {
        fields: {
          id: field.column(type.Int()).id(),
          count: field.column(type.IntegerNumber()),
        },
      }),
    },
  }),
);
