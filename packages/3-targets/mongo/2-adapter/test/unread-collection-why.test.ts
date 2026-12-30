import { describe, expect, it } from 'vitest';
import { unreadCollectionWhy } from '../src/core/migrations/unread-collection-why';

describe('why a declared collection is reported as missing though the database has it', () => {
  it('says that it is there and how to rename it without losing a write', () => {
    expect(unreadCollectionWhy('prisma_locks')).toBe(
      'The database has this collection, but it is not read, because names that begin with "prisma_" are Prisma\'s. Do not create it: its documents are there. Instead map every model stored in it to one other collection name in the contract source, and run `prisma contract emit`. If an application still runs with Prisma 6, give its schema the new name too. Stop every write to the collection, because a later one would create the old collection again. Then rename the collection, before an application that uses the new name runs, because its first write would create the new collection and the rename would fail: with `prisma migration plan` and `prisma db migrate` when Prisma\'s migrations already change this database, otherwise by hand, with db.getCollection("prisma_locks").renameCollection(<new name>). Then run this command again, and deploy the application that uses the new name.',
    );
  });

  const RECORD_NAMES = [
    'prisma_signatures',
    'prisma_config',
    'prisma_ledger',
    '_prisma_migrations',
  ];

  it.each(RECORD_NAMES)('never says to rename %s', (collection) => {
    expect(unreadCollectionWhy(collection)).toBe(
      "Prisma keeps its own records in a collection of this name, so no contract may store a model in it. If the documents in it are your application's, run `prisma db sign` first: it says how to move them before it changes anything. Otherwise leave the collection as it is, map every model stored in it to one other collection name in the contract source, and run `prisma contract emit`.",
    );
  });

  const ASK_AUTHOR =
    'The contract is that of extension "audit": ask its author for a version that stores its documents in a collection of another name.';

  it('tells the user of an extension only what the user can do', () => {
    expect(unreadCollectionWhy('prisma_locks', 'audit')).toBe(
      `The database has this collection, but it is not read, because names that begin with "prisma_" are Prisma's. ${ASK_AUTHOR}`,
    );
  });

  it.each(RECORD_NAMES)('gives an extension that declares %s its own reason', (collection) => {
    expect(unreadCollectionWhy(collection, 'audit')).toBe(
      `Prisma keeps its own records in a collection of this name, so no contract may store a model in it. ${ASK_AUTHOR}`,
    );
  });
});
