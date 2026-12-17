import { defineContract, postgres18, postgresDriver } from '@prisma/orm-postgres/contract-builder';
import postgres from '@prisma/orm-postgres/runtime';

const contract = defineContract(
  { requiredCapabilities: [...postgres18, ...postgresDriver] },
  ({ field, model, type }) => ({
    models: {
      Item: model('Item', {
        fields: {
          id: field.column(type.Int()).id(),
          price: field.column(type.Decimal()),
        },
      }),
    },
  }),
);

const db = postgres({ contract, url: 'postgres://localhost/app' });

export const firstPrice = () => db.orm.public.Item.select('id', 'price').first();
export const prices = async () => await db.orm.public.Item.select('id', 'price').all();
