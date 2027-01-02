import { BigNumber } from '@prisma/orm-mongo/bson';
import mongo, { type MongoOptions } from '@prisma/orm-mongo/runtime';
import { contractFromJson } from '@prisma/orm-mongo/static';
import type { Contract } from './contract';
import contractJson from './contract.json' with { type: 'json' };

type Log = NonNullable<MongoOptions<Contract>['log']>;

const client = (url: string, log?: Log) =>
  mongo({
    contract: contractFromJson<Contract>(contractJson),
    url,
    ...(log === undefined ? {} : { log }),
  });

const user = {
  id: '65f000000000000000000002',
  email: 'grace@example.com',
  age: 45,
  plan: 'pro',
  visits: 9007199254740993n,
  nicknames: ['Amazing Grace'],
  scores: [1, null, 3],
};

const search = {
  id: '65f000000000000000000005',
  userId: user.id,
  timestamp: new Date('2027-01-02T03:04:05.678Z'),
  query: 'relay',
};

export const rows = {
  users: [
    {
      id: '65f000000000000000000001',
      email: 'ada@example.com',
      age: null,
      plan: 'free',
      visits: null,
      nicknames: [],
      scores: [],
    },
    user,
  ],
  products: [
    {
      id: '65f000000000000000000003',
      name: 'Relay',
      description: null,
      code: 'R-1',
      price: { amount: new BigNumber('19.99'), currency: 'EUR' },
      embedding: [0.5, -1.25],
      status: 'active' as const,
      metadata: { tags: ['a', 'b'], nested: { ok: true } },
      supplierId: '65f000000000000000000006',
    },
  ],
  /** The supplier of the product was never stored, which an optional relation over a required key allows. */
  suppliers: [{ id: '65f000000000000000000003', supplier: null }],
  orders: [
    {
      id: '65f000000000000000000004',
      tracking: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
      userId: user.id,
      history: [{ status: 'placed', timestamp: new Date('2027-01-02T03:04:05.678Z') }],
    },
  ],
  searches: [{ ...search, type: 'search' as const }],
};

/** Writes every row but the first user's, which a migration filled in. */
export async function writeRows(url: string) {
  const db = client(url);
  try {
    await db.orm.users.create(user);
    await db.orm.products.createAll(rows.products);
    await db.orm.orders.createAll(rows.orders);
    await db.orm.events.variant('search').create(search);
  } finally {
    await db.close();
  }
}

export async function addRow(url: string) {
  const db = client(url);
  try {
    return await db.orm.users.create({
      email: 'new@example.com',
      plan: 'free',
      nicknames: [],
      scores: [],
    });
  } finally {
    await db.close();
  }
}

export async function readRows(url: string, log: Log) {
  const db = client(url, log);
  try {
    return {
      users: await db.orm.users.orderBy({ email: 1 }).all(),
      products: await db.orm.products.all(),
      suppliers: await db.orm.products.select('id').include('supplier').all(),
      orders: await db.orm.orders.all(),
      searches: await db.orm.events.variant('search').all(),
    };
  } finally {
    await db.close();
  }
}
