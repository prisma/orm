import pgvector from '@prisma/orm-extension-pgvector/runtime';
import { createPostgresControlClient } from '@prisma/orm-postgres/control';
import postgres, { BigNumber, type PostgresOptions } from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';
import type { Contract } from './contract';
import contractJson from './contract.json' with { type: 'json' };
import audit from './extension/runtime.ts';

type Log = NonNullable<PostgresOptions<Contract>['log']>;

const client = (url: string, log?: Log) =>
  postgres({
    contract: contractFromJson<Contract>(contractJson),
    url,
    extensions: [pgvector, audit],
    ...(log === undefined ? {} : { log }),
  });

const user = {
  id: '018f3c5e-0000-7000-8000-000000000002',
  email: 'grace@example.com',
  age: 45,
  plan: 'pro',
  nicknames: ['Amazing Grace', 'a "quoted", name'],
  scores: [1, null, 3],
  address: { street: '1 Main St', city: 'Arlington', zip: null },
  createdAt: new Date('2027-01-02T03:04:05.678Z'),
};

const bug = {
  id: '018f3c5e-0000-7000-8000-000000000003',
  title: 'Moth in the relay',
  userId: user.id,
  severity: 'high',
};

const invoice = { id: 7n, state: 'paid' as const, userId: user.id };

export const rows = {
  users: [
    {
      id: '018f3c5e-0000-7000-8000-000000000001',
      email: 'ada@example.com',
      age: null,
      plan: 'free',
      nicknames: [],
      scores: [],
      address: null,
      createdAt: new Date('2027-01-01T00:00:00.000Z'),
    },
    user,
  ],
  posts: [
    {
      id: 9007199254740993n,
      title: 'Compilers',
      priority: 1 as const,
      price: new BigNumber('12345678.9'),
      metadata: { tags: ['a', 1, null], nested: { ok: true } },
      embedding: [0.5, -1, 2],
      authorId: user.id,
      expiresAt: new Date('2027-02-01T00:00:00.000Z'),
    },
  ],
  tasks: [{ ...bug, type: 'bug' as const }],
  invoices: [{ ...invoice, user: { email: user.email } }],
};

/** Writes every row but the first user's, which a migration filled in. */
export async function writeRows(url: string) {
  const db = client(url);
  try {
    const { public: app, billing } = db.orm;
    await app.User.create(user);
    await app.Post.createAll(rows.posts);
    await app.Task.variant('bug').create(bug);
    await billing.Invoice.create(invoice);
  } finally {
    await db.close();
  }
}

export async function addRow(url: string) {
  const db = client(url);
  try {
    return await db.orm.public.User.create({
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
    const { public: app, billing } = db.orm;
    return {
      users: await app.User.orderBy((u) => u.email.asc()).all(),
      posts: await app.Post.all(),
      tasks: await app.Task.all(),
      invoices: await billing.Invoice.include('user', (u) => u.select('email')).all(),
    };
  } finally {
    await db.close();
  }
}

export async function readContract(url: string, storageHash: string) {
  const control = createPostgresControlClient({ connection: url });
  try {
    return await control.readContract(storageHash);
  } finally {
    await control.close();
  }
}
