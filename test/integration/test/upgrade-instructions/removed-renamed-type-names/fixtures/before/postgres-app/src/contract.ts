import { defineContract, postgres18, postgresDriver } from '@prisma/orm-postgres/contract-builder';

export const contract = defineContract(
  { requiredCapabilities: [...postgres18, ...postgresDriver] },
  ({ field, model, type: t }) => ({
    models: {
      Account: model('Account', {
        fields: {
          id: field.column(t.Int4()).id(),
          visits: field.column(t.SmallInt()),
          rank: field.column(t.BigIntNumber()),
          price: field.column(t.Numeric(10, 2)),
          exact: field.column(t.NumericString(4)),
          huge: field.column(t.UnboundedInt()),
          ratio: field.column(t.Real()),
          label: field.column(t.VarChar(32)),
          flags: field.column(t.VarBit(8)),
          short: field.column(t.sql.String(5)),
        },
      }),
    },
  }),
);
