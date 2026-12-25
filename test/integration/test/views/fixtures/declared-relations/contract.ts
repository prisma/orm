import { defineContract, postgres18, postgresDriver } from '@internal/postgres/contract-builder';

const int4 = { codecId: 'pg/int4@1' } as const;
const int8 = { codecId: 'pg/int8@1' } as const;
const text = { codecId: 'pg/text@1' } as const;

/**
 * Relations that name the fields they join on. `Customer` is related to `Totals` by its e-mail address, and to `Yearly` through `Reading`. `Yearly` is a view with the policy `observed` in a schema of its own, whose rows two fields identify together.
 */
export const contract = defineContract(
  { requiredCapabilities: [...postgres18, ...postgresDriver], namespaces: ['reports'] },
  ({ field, model, rel }) => {
    const Customer = model('Customer', {
      fields: { id: field.column(int4).id(), email: field.column(text).unique() },
    });
    const Order = model('Order', {
      fields: { id: field.column(int4).id(), email: field.column(text) },
    }).sql({ table: 'order' });
    const Totals = model('Totals', {
      fields: {
        customerEmail: field.column(text).unique().column('customer_email'),
        orders: field.column(int8),
      },
      relations: {
        customer: rel.belongsTo(Customer, { from: 'customerEmail', to: 'email', optional: true }),
        orderRows: rel.hasMany(Order, { by: 'email' }),
      },
    }).sql({ view: 'customer_totals' });
    const Yearly = model('Yearly', {
      namespace: 'reports',
      fields: { year: field.column(int4), region: field.column(text), total: field.column(int8) },
    })
      .attributes(({ fields, constraints }) => ({
        uniques: [constraints.unique([fields.year, fields.region])],
      }))
      .sql({ view: 'yearly', control: 'observed' });
    const Reading = model('Reading', {
      fields: {
        customerId: field.column(int4).column('customer_id'),
        year: field.column(int4),
        region: field.column(text),
      },
    })
      .attributes(({ fields, constraints }) => ({
        id: constraints.id([fields.customerId, fields.year, fields.region]),
      }))
      .sql({ table: 'reading' });
    return {
      models: {
        Customer: Customer.relations({
          totals: rel.hasOne(Totals, { by: 'customerEmail', localFields: 'email' }),
          reports: rel.manyToMany(Yearly, {
            through: Reading,
            from: 'customerId',
            to: ['year', 'region'],
            targetFields: ['year', 'region'],
          }),
        }).sql({ table: 'customer' }),
        Order,
        Reading,
        Totals,
        Yearly,
      },
    };
  },
);
