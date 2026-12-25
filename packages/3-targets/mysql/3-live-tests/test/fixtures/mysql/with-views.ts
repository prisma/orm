import { defineContract, type mysql8_4, mysqlDriver } from '@internal/mysql/contract-builder';
import mysql from '@internal/mysql/runtime';

/** A MySQL client of a contract whose views hold computed values, with relations in both directions. */
export const mysqlWithViews = (url: string, capabilities: readonly (typeof mysql8_4)[number][]) =>
  mysql({
    url,
    verifyContractSignature: false,
    contract: defineContract(
      { requiredCapabilities: [...capabilities, ...mysqlDriver] },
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
    ),
  });
