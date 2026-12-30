import { defineContract, postgres18, postgresDriver } from '@prisma/orm-postgres/contract-builder';

export const contract = defineContract(
  { requiredCapabilities: [...postgres18, ...postgresDriver] },
  ({ field, model, type }) => ({
    models: {
      Account: model('Account', {
        fields: {
          id: field.column(type.Int4()).id(),
          visits: field.column(type.SmallInt()),
        },
      }),
    },
  }),
);
