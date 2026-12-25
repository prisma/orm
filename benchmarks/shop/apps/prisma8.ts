import postgres from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';
import { databaseUrl, newCustomer, newOrder, serve } from './server.ts';
import type { Contract } from './shop.d.ts';
import contractJson from './shop.json' with { type: 'json' };

const db = postgres({
  contract: contractFromJson<Contract>(contractJson),
  url: databaseUrl ?? '',
  verifyContractSignature: false,
});
const { Customer, Order } = db.orm.public;

const customersAfter = (n: number, count: number) =>
  Customer.where((c) => c.id.gt(n))
    .orderBy((c) => c.id.asc())
    .limit(count)
    .all();

serve({
  customer: (n) => Customer.first({ id: n }),
  customers: (n) => customersAfter(n, 50),
  names: (n) =>
    Customer.select('id', 'company', 'city')
      .where((c) => c.id.gt(n))
      .orderBy((c) => c.id.asc())
      .limit(50)
      .all(),
  export: (n) => customersAfter(n, 500),
  loop: async (n) => {
    let total = 0;
    for await (const customer of customersAfter(n, 500)) total += customer.id;
    return { total };
  },
  order: (n) => Order.where({ id: n }).include('customer').include('items').first(),
  account: (n) =>
    Customer.where({ id: n })
      .include('orders', (orders) =>
        orders
          .orderBy((o) => o.id.desc())
          .limit(10)
          .include('items'),
      )
      .first(),
  signup: () => Customer.create(newCustomer()),
  edit: (n) => Customer.where({ id: n }).updateFirst({ city: `City ${n % 7}` }),
  checkout: (n) => {
    const { order, items } = newOrder(n);
    return Order.create({ ...order, items: (i) => i.create(items) });
  },
});
