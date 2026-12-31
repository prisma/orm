---
type: Subject Page
title: "The cache"
description: "How you cache a read, what its key has to name, when the cache doesn't answer, how an entry is removed after a write, and what the store decides. For example: the key doesn't know who has asked, so if the rows depend on the user, the user has to be in the key. How such a middleware is built is explained on Writing a middleware."
x-belongs-to: /design/subjects/runtime-and-middleware.md
---

# The cache

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Runtime and middleware](../runtime-and-middleware.md). <!-- recall -->

The cache is a middleware that keeps the results of reads, and answers with them the next time without asking the database. It comes with Prisma ORM, and does only what you tell it: you mark the reads that it is to keep, and you name the entries that a write makes out of date.

Two things are therefore up to you. The key of an entry has to name everything on which its rows depend, or somebody gets the rows of another. And an entry has to be removed at the right moment, or somebody gets old rows.

The entries are kept in a *store*, which decides how long they live and which you can exchange, because applications want different things here ([ADR 266](../../../architecture%20docs/adrs/ADR%20266%20-%20The%20cache%20middleware%20passes%20data%20to%20its%20store,%20and%20the%20store%20decides%20how%20to%20cache.md)).

## The cache keeps only the reads that you mark

You mark a read with an annotation at the end of the call. All other reads go to the database. The cache is a package of its own, which you install: `@prisma/orm-extension-middleware-cache`. This web server caches the ten newest users of a country:

```ts
import {
  cacheAnnotation,
  createCacheMiddleware,
  invalidateAnnotation,
} from '@prisma/orm-extension-middleware-cache';

const cache = createCacheMiddleware();
export const db = postgres({ contract, url, middleware: [cache] });

const users = await db.orm.public.User
  .where({ country })
  .orderBy((user) => user.createdAt.desc())
  .limit(10)
  .all((meta) => meta.annotate(cacheAnnotation({ key: `newest-users-${country}` })));
```

On SQL databases, a call of the ORM client is kept as a whole. If there is an entry, the client sends no statement. A query of the query builder can be marked, too, and its rows are kept. Only a read that was completed is stored.

Mark a read only if old rows do no harm for a while, because a write can miss an entry, which then stays until its time is over. The cache gains most with a read that is sent often, and for which you can easily name each write that changes its rows. A marked read may return old rows, also if a decision rests on them, such as a payment on a balance.

Raw SQL can't have an annotation, so it can't be cached. On a write, `cacheAnnotation` is a type error.

## If the rows of a read depend on the user, the key of the cache entry has to contain the user

If the rows of a read depend on the user or the customer in any way, write a key that names them, and any other value on which the rows depend, such as a page number. The cache looks only at the key. If the key doesn't name the user, the first one who asks fills the entry, and all others get their rows. With the key `profile`, everybody would see the profile of whoever came first. `profile-42` is right.

**This is also so in a multi-tenant application whose middleware keeps the data of customers apart,** by adding a condition for the present customer to each query. If one customer has filled the entry `newest-orders`, the next one gets the orders of the first. The cache answers a call of the ORM client before there is a statement, so the condition isn't added at all. For a query of the query builder, it is added, but the cache still answers with what it has under this key. The key has to be `newest-orders-` with the id of the customer.

If you give no key, the cache computes one from the contract, and from the statements that the read would send, with their parameters. Two requests with the same computed key share an entry. If you have written the customer into the query yourself, as in `where({ customerId })`, the key contains them, and this is enough. But for a call of the ORM client, the key may lack a condition or a value that only a middleware adds ([ADR 271](../../../architecture%20docs/adrs/ADR%20271%20-%20The%20runtime%20middleware%20observes%20a%20tree%20of%20activities,%20each%20started,%20ended%20and%20finalized.md)). It is safer to write a key that names the customer in each case.

A key that you write has three more traps:

- **It belongs to one query and one method.** If `first()` and `all()` share a key, one of them fails or returns the wrong value, because one expects a record and the other a list.
- **It stays the same when the contract changes.** After a deploy with a new column, a read can still find an entry without it, until its time is over. A computed key changes with the contract. The [README of the package](../../../../packages/3-extensions/middleware-cache/README.md#cache-key-composition) describes the case.
- **It can appear in logs and in the store.** So it shouldn't contain personal data, such as an email address.

The option `deriveKey` changes how keys are computed, for example to begin each with a prefix. It isn't used for calls of the ORM client, or if you name a key. So it can't be used to keep the data of customers apart.

## The cache never answers a read in a transaction or on a dedicated connection

A *dedicated connection* is one that your code or an extension keeps for certain queries, such as those of one user. A marked read goes to the database there and in a transaction, too, and its result isn't kept:

- **In a transaction,** a read has to see the transaction's own changes, which others must not see yet.
- **On a dedicated connection,** as the extension for Supabase has one for the queries of a user, a setting such as a role can decide which rows come back. This concerns you if you use this extension, or if your code takes a connection from the runtime with `connection()`.

So if you tell the database in one of these ways for which customer a query runs, as row-level security needs it, nothing of these reads is cached. On Supabase, this is so for every read for a user ([The extension for Supabase](../extensions/supabase.md)).

## A write lists the entries to remove, and the cache removes them only when nothing can undo the write any more

You name the keys in an annotation on the write. The cache doesn't work out by itself which entries a write concerns, so every write that can change the rows has to name them. When the server merges two users, for example, one of them is deleted, and may be in the list of the newest:

```ts
await db.transaction(async (tx) => {
  await tx.orm.public.Post.where({ userId: oldId }).updateAll({ userId: newId });
  await tx.orm.public.User.where({ id: oldId }).deleteFirst((meta) =>
    meta.annotate(invalidateAnnotation({ keys: [`newest-users-${country}`] })),
  );
});
```

The list also changes when a user is created. And if a user moves from Germany to France, two lists change, so this write names two keys. Your code has to read the old country first:

```ts
const before = await db.orm.public.User.select('country').first({ id });
await db.orm.public.User.where({ id }).updateFirst({ country: 'FR' }, (meta) =>
  meta.annotate(
    invalidateAnnotation({ keys: [`newest-users-${before?.country}`, 'newest-users-FR'] }),
  ),
);
```

The cache removes the entries when nothing can undo the write any more, in the first example when the transaction has committed. After a rollback, they stay. If the runtime can't know whether the write is stored, they are removed, because this costs one needless read at most. The entries are gone when your `await` returns, in a transaction that of `db.transaction`, because it waits for the store.

If the store can't remove an entry, only the log says so, because the write is stored already. The entry then stays until its time is over.

## Remove entries yourself only after the commit

With `await cache.invalidate({ keys: ['newest-users-DE'] })`, you remove entries yourself. You need this if a write can't carry the annotation, as a write in raw SQL or one of the ORM client on MongoDB, or if another program has changed the data.

In a transaction, call it after `db.transaction` has returned. Before the commit, another request could still read the old rows and store them again. Call it also if `db.transaction` fails with `RUNTIME.TRANSACTION_COMMIT_FAILED`, because the changes may be stored all the same.

If the store can't remove the entries, this call fails, so you learn of it.

You can't name an entry with a computed key here, because you don't see the key. It goes with its [group](#the-store-decides-how-long-the-entries-of-the-cache-live), if your store has groups, or when its time is over.

## As a rule, the store refuses the rows of a read during which the entry was removed

If an entry is removed while a read of it is running, the store refuses the rows of this read, because they may be from before the write:

| Request A, a read | Request B, a write |
| --- | --- |
| finds no entry, and gets version 3 of the key | |
| reads the old rows from the database | |
| | changes the rows and commits |
| | has the entry removed, and the store raises the version to 4 |
| wants to store its rows for version 3, and the store refuses | |

For this, the store keeps a version for each key, also for one without an entry, and each removal raises it. The store has this task, and not the cache, because all servers that share it have to agree on the number.

A read that takes longer than the store remembers a raised version can still store old rows. So a store has to remember it for as long as a read can take. The one that comes with the cache does so for the lifetime of an entry, which is a minute by default.

## The store decides how long the entries of the cache live

You give the cache its store when you create it. The one that is supplied keeps up to 1,000 entries for a minute each, in the memory of one process, and you can change both numbers:

```ts
import { createCacheMiddleware, createInMemoryCacheStore } from '@prisma/orm-extension-middleware-cache';

const cache = createCacheMiddleware({
  store: createInMemoryCacheStore({ maxEntries: 10_000, ttlMs: 5 * 60_000 }),
});
```

Only the store has an option for the lifetime. If the cache or the annotation had one as well, the two could disagree.

**If your application runs on several servers, they need a store that they share,** for example one that uses Redis. Only the one in memory is supplied, so you write a shared one yourself, or take one that somebody else has written. With one store in each process, a removal reaches only one of them, and the others go on with the old rows until these expire.

**If the store fails during a read, the read fails, too,** even if the database has already answered and only keeping the rows fails. So if a shared store is down, the pages with marked reads are down as well.

A store can also group entries, for example by tags. You name the groups on a read, as in `cacheAnnotation({ meta: { tags: ['users'] } })`, and in the same way on a write or in `cache.invalidate`. The cache passes `meta` on without looking at it. The supplied store has no groups. It refuses a removal with `meta`, because one that silently does nothing would be worse, and it then removes none of the keys that stand beside it either. On a write, only the log says so.

If you write a store, [ADR 266](../../../architecture%20docs/adrs/ADR%20266%20-%20The%20cache%20middleware%20passes%20data%20to%20its%20store,%20and%20the%20store%20decides%20how%20to%20cache.md) has all of its duties. Above all, it compares the version and stores the value in one step. It raises the version of every key that it is asked to remove, and of the groups. It remembers a raised version for as long as a read can take. And it gives back values with their types, which plain JSON doesn't do for a `Date` or a `bigint`.

You could also write a cache of your own, because this one uses only the hooks and annotations that every middleware can use.
