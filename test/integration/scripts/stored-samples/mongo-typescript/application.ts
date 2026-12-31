import mongo, { type MongoOptions } from '@prisma/orm-mongo/runtime';
import { contractFromJson } from '@prisma/orm-mongo/static';
import type { Contract } from './contract.d';
import contractJson from './contract.json' with { type: 'json' };

type Log = NonNullable<MongoOptions<Contract>['log']>;

const client = (url: string, log?: Log) =>
  mongo({
    contract: contractFromJson<Contract>(contractJson),
    url,
    ...(log === undefined ? {} : { log }),
  });

const writtenPost = { id: '65f000000000000000000002', kind: 'post', title: 'Shopping' };
const writtenPage = { id: '65f000000000000000000003', kind: 'page', path: '/about' };

/** The first post is the document that was there before the contract changed. It holds the embedded models. */
export const rows = {
  posts: [
    {
      id: '65f000000000000000000001',
      kind: 'post',
      title: 'Travel',
      author: { name: 'Ada' },
      comments: [{ text: 'Rome' }],
    },
    writtenPost,
  ],
  pages: [writtenPage],
};

export async function writeRows(url: string) {
  const db = client(url);
  try {
    await db.orm.posts.create(writtenPost);
    await db.orm.pages.create(writtenPage);
  } finally {
    await db.close();
  }
}

export async function addRow(url: string) {
  const db = client(url);
  try {
    return await db.orm.posts.create({ kind: 'post', title: 'New' });
  } finally {
    await db.close();
  }
}

export async function readRows(url: string, log: Log) {
  const db = client(url, log);
  try {
    return {
      posts: await db.orm.posts.where({ kind: 'post' }).all(),
      pages: await db.orm.pages.where({ kind: 'page' }).all(),
    };
  } finally {
    await db.close();
  }
}
