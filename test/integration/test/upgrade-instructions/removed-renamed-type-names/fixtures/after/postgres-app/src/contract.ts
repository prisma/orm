import { defineContract, postgres18, postgresDriver } from '@prisma/orm-postgres/contract-builder';

export const contract = defineContract(
  { requiredCapabilities: [...postgres18, ...postgresDriver] },
  ({ field, model, type: t }) => ({
    models: {
      Account: model('Account', {
        fields: {
          id: field.column(t.Int4()).id(),
          visits: field.column(t.Int2()),
          rank: field.column(t.Int8Number()),
          price: field.column(t.NumericString(10, 2)),
          exact: field.column(t.NumericString(4)),
          huge: field.column(t.NumericBigInt()),
          ratio: field.column(t.Float4()),
          label: field.column(t.Varchar(32)),
          flags: field.column(t.Varbit(8)),
          short: field.column(t.sql.Varchar(5)),
        },
      }),
    },
  }),
);
