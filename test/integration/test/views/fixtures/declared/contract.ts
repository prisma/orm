import {
  defineContract,
  enumType,
  member,
  nativeEnum,
  pg,
  postgres18,
  postgresDriver,
} from '@internal/postgres/contract-builder';

const int4 = { codecId: 'pg/int4@1' } as const;
const numeric = { codecId: 'pg/numeric@1' } as const;
const text = { codecId: 'pg/text@1' } as const;

const Region = enumType('Region', text, member('North', 'north'), member('South', 'south'));
const OrderState = nativeEnum('OrderState', 'open', 'paid').map('order_state');

/** The contract of `../view`, declared in TypeScript, without the value object, which only a Prisma schema can declare. */
export const contract = defineContract(
  { requiredCapabilities: [...postgres18, ...postgresDriver] },
  ({ field, model, rel }) => {
    const Customer = model('Customer', {
      fields: { id: field.column(int4).id(), region: field.namedType(Region) },
    });
    const Totals = model('Totals', {
      fields: {
        customerId: field.column(int4).unique().column('customer_id'),
        orders: field.column({ codecId: 'pg/int8@1' }),
        spent: field.column(numeric).optional(),
        average: field.column({ ...numeric, typeParams: { precision: 10, scale: 2 } }).optional(),
        region: field.namedType(Region),
        lastState: field.column(pg.enum(OrderState)).optional().column('last_state'),
        products: field.column(text).many({ elementsNullable: true }),
      },
      relations: {
        customer: rel.belongsTo(Customer, { from: 'customerId', to: 'id', optional: true }),
      },
    })
      .attributes(({ fields, constraints }) => ({
        uniques: [constraints.unique([fields.region, fields.customerId])],
      }))
      .sql({ view: 'customer_totals' });
    return {
      enums: { Region },
      models: {
        Customer: Customer.relations({
          totals: rel.hasOne(Totals, { by: 'customerId' }),
        }).sql({ table: 'customer' }),
        Totals,
      },
    };
  },
);
