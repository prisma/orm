import { createPostgresControlClient } from '@prisma/orm-postgres/control';
import postgres, { type PostgresOptions } from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';
import type { Contract } from './contract.d';
import contractJson from './contract.json' with { type: 'json' };

type Log = NonNullable<PostgresOptions<Contract>['log']>;

const client = (url: string, log?: Log) =>
  postgres({
    contract: contractFromJson<Contract>(contractJson),
    url,
    ...(log === undefined ? {} : { log }),
  });

const author = { id: '018f3c5e-0000-7000-8000-000000000001', name: 'Ada' };
const book = { id: '018f3c5e-0000-7000-8000-000000000002', title: 'Notes', authorId: author.id };
const orphan = {
  id: '018f3c5e-0000-7000-8000-000000000003',
  title: 'Sketches',
  authorId: '018f3c5e-0000-7000-8000-000000000009',
};

export const rows = {
  authors: [author],
  books: [
    { ...book, author },
    { ...orphan, author: null },
  ],
  shelves: [
    { authorId: author.id, books: 1n, author },
    { authorId: orphan.authorId, books: 1n, author: null },
  ],
};

export async function writeRows(url: string) {
  const db = client(url);
  try {
    await db.orm.public.Author.create(author);
    await db.orm.public.Book.createAll([book, orphan]);
  } finally {
    await db.close();
  }
}

export async function addRow(url: string) {
  const db = client(url);
  try {
    return await db.orm.public.Book.create({ title: 'New', authorId: author.id });
  } finally {
    await db.close();
  }
}

export async function readRows(url: string, log: Log) {
  const db = client(url, log);
  try {
    const { Author, Book, Shelf } = db.orm.public;
    return {
      authors: await Author.all(),
      books: await Book.include('author')
        .orderBy((b) => b.title.asc())
        .all(),
      shelves: await Shelf.include('author')
        .orderBy((s) => s.authorId.asc())
        .all(),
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
