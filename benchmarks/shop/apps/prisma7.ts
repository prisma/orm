import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './prisma7-client/client.ts';
import { databaseUrl, newCustomer, newOrder, serve } from './server.ts';

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: databaseUrl, max: 10 }),
});

const customersAfter = (n: number, take: number) =>
  prisma.customer.findMany({ where: { id: { gt: n } }, orderBy: { id: 'asc' }, take });

serve({
  customer: (id) => prisma.customer.findUnique({ where: { id } }),
  customers: (n) => customersAfter(n, 50),
  names: (n) =>
    prisma.customer.findMany({
      where: { id: { gt: n } },
      orderBy: { id: 'asc' },
      take: 50,
      select: { id: true, company: true, city: true },
    }),
  export: (n) => customersAfter(n, 500),
  loop: async (n) => {
    let total = 0;
    for (const customer of await customersAfter(n, 500)) total += customer.id;
    return { total };
  },
  order: (id) =>
    prisma.order.findUnique({ where: { id }, include: { customer: true, items: true } }),
  account: (id) =>
    prisma.customer.findUnique({
      where: { id },
      include: { orders: { orderBy: { id: 'desc' }, take: 10, include: { items: true } } },
    }),
  signup: (n) => prisma.customer.create({ data: newCustomer(n) }),
  edit: (id) => prisma.customer.update({ where: { id }, data: { city: `City ${id % 7}` } }),
  checkout: (n) => {
    const { order, items } = newOrder(n);
    return prisma.order.create({ data: { ...order, items: { create: items } } });
  },
});
