import { createPostgresControlClient } from '@prisma/orm-postgres/control';
import postgres, { type PostgresOptions } from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';
import type { Contract } from './contract';
import contractJson from './contract.json' with { type: 'json' };

type Log = NonNullable<PostgresOptions<Contract>['log']>;

const client = (url: string, log?: Log) =>
  postgres({
    contract: contractFromJson<Contract>(contractJson),
    url,
    ...(log === undefined ? {} : { log }),
  });

export const rows = {
  notes: [{ id: '018f3c5e-0000-7000-8000-000000000001', title: 'Shopping', body: 'Milk' }],
};

export async function writeRows(url: string) {
  const db = client(url);
  try {
    await db.orm.public.Note.createAll(rows.notes);
  } finally {
    await db.close();
  }
}

export async function addRow(url: string) {
  const db = client(url);
  try {
    return await db.orm.public.Note.create({ title: 'New' });
  } finally {
    await db.close();
  }
}

export async function readRows(url: string, log: Log) {
  const db = client(url, log);
  try {
    return { notes: await db.orm.public.Note.all() };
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
