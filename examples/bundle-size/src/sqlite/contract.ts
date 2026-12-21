import { defineContract, sqlite3_38, sqliteDriver } from '@prisma/orm-sqlite/contract-builder';

export const contract = defineContract(
  { requiredCapabilities: [...sqlite3_38, ...sqliteDriver] },
  ({ field, model, type }) => ({
    models: {
      Note: model('Note', {
        fields: {
          id: field.column(type.sql.Char(36)).id(),
        },
      }),
    },
  }),
);
