import { defineContract, mariadb10_11, mariadbDriver } from '@internal/mariadb/contract-builder';
import mariadb from '@internal/mariadb/runtime';
import { describeViewReads, type ViewsClient } from '../suites/view-reads';
import { mariadbLiveServer } from './server';

const contract = defineContract(
  { requiredCapabilities: [...mariadb10_11, ...mariadbDriver] },
  ({ field, model, rel, type }) => {
    const Customer = model('Customer', {
      fields: { id: field.column(type.Int()).id(), name: field.column(type.String()) },
    });
    const Totals = model('Totals', {
      fields: {
        customerId: field.column(type.Int()).unique(),
        orders: field.column(type.BigInt()),
        spent: field.column(type.Decimal({ precision: 42, scale: 2 })).optional(),
        lastPaidAt: field.column(type.DateTime()),
        returning: field.column(type.Boolean()).column('returning_customer'),
      },
      relations: {
        customer: rel.belongsTo(Customer, { from: 'customerId', to: 'id', optional: true }),
      },
    }).sql({ view: 'totals' });
    const OrderLine = model('OrderLine', {
      fields: { customerId: field.column(type.Int()), info: field.column(type.Json()) },
      relations: {
        customers: rel.hasMany(Customer, { by: 'id', localFields: 'customerId' }),
      },
    }).sql({ view: 'order_line' });
    const BrokenFlags = model('BrokenFlags', {
      fields: { flag: field.column(type.Boolean()) },
    }).sql({ view: 'broken_flags' });
    return {
      models: {
        Customer: Customer.relations({
          totals: rel.hasOne(Totals, { by: 'customerId' }),
        }).sql({ table: 'customer' }),
        Totals,
        OrderLine,
        BrokenFlags,
      },
    };
  },
);

describeViewReads(mariadbLiveServer, {
  'one query per relation': (url) =>
    // The same models, declared for another target.
    mariadb({ url, contract, verifyContractSignature: false }) as unknown as ViewsClient,
});
