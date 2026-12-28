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

const written = [{ id: '65f000000000000000000002', title: 'Shopping' }];

/** The first is the document that was there before the contract changed. It also holds the fields the schema marks `@ignore`. */
export const rows = {
  notes: [{ id: '65f000000000000000000001', title: 'Travel' }, ...written],
};

export async function writeRows(url: string) {
  const db = client(url);
  try {
    await db.orm.notes.createAll(written);
  } finally {
    await db.close();
  }
}

export async function addRow(url: string) {
  const db = client(url);
  try {
    return await db.orm.notes.create({ title: 'New' });
  } finally {
    await db.close();
  }
}

export async function readRows(url: string, log: Log) {
  const db = client(url, log);
  try {
    return { notes: await db.orm.notes.all() };
  } finally {
    await db.close();
  }
}
