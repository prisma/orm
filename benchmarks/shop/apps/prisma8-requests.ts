import type { PostgresClient } from '@prisma/orm-postgres/runtime';
import { newCustomer, newOrder, type Requests } from './server.ts';
import type { Contract } from './shop.d.ts';

type Collections = Pick<PostgresClient<Contract>['orm']['public'], 'Customer' | 'Order'>;

/** The ten requests as ORM calls. Both commands use them. */
export function requestsOf({ Customer, Order }: Collections) {
  const customersAfter = (n: number, count: number) =>
    Customer.where((c) => c.id.gt(n))
      .orderBy((c) => c.id.asc())
      .limit(count)
      .all();

  return {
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
    signup: (n) => Customer.create(newCustomer(n)),
    edit: (n) => Customer.where({ id: n }).updateFirst({ city: `City ${n % 7}` }),
    checkout: (n) => {
      const { order, items } = newOrder(n);
      return Order.create({ ...order, items: (i) => i.create(items) });
    },
  } satisfies Requests;
}
