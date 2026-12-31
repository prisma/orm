---
type: Subject Page
title: "The cache"
description: "How you cache a read, what its key has to name, when the cache doesn't answer, how an entry is removed after a write, and what the store decides. For example: the key doesn't know who has asked, so if the rows depend on the user, the user has to be in the key. How such a middleware is built is explained on Writing a middleware."
x-belongs-to: /design/subjects/runtime-and-middleware.md
---

# The cache

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Runtime and middleware](../runtime-and-middleware.md). <!-- recall -->

The cache is a middleware that keeps the results of reads, and answers with them the next time without asking the database. It comes with Prisma ORM[^POS-45532], and does only what you tell it: you mark the reads that it is to keep[^POS-85980], and you name the entries that a write makes out of date.[^POS-97741]

[^POS-45532]: **POS-45532.** The cache is the only middleware that Prisma ORM brings. *Scope:* Every other one is written by an application or an extension. The cache is a package of its own, `@prisma/orm-extension-middleware-cache`, which has to be installed separately. *Explained in:* [Glossary](../../glossary.md#middleware), [Runtime and middleware](../runtime-and-middleware.md#you-add-middleware-to-check-log-or-cache-your-queries)
[^POS-85980]: **POS-85980.** The cache must answer and store only reads that carry `cacheAnnotation`. *Scope:* Every read. One with `cacheAnnotation({ bypass: true })` neither uses the cache nor fills it. *Explained in:* [Runtime and middleware](../runtime-and-middleware.md#middleware-can-stop-rewrite-or-answer-a-query)
[^POS-97741]: **POS-97741.** The cache must remove only the entries that a write or the application names, and not work out by itself which ones a write concerns. *Scope:* Every write. It names them by their keys, or by data that the store knows how to group.

Two things are therefore up to you. The key of an entry has to name everything on which its rows depend[^POS-426060], or somebody gets the rows of another. And an entry has to be removed at the right moment, or somebody gets old rows.

[^POS-426060]: **POS-426060.** The key of an entry in the cache has to name everything on which the rows of the read depend. *Scope:* Every marked read, because the cache looks only at the key: whoever asks first fills the entry, and all others get those rows. A key that an application writes names, for example, the user, the tenant and the page number. A computed key contains the parameters of the statement. POS-17502 says what this means for the user.

The entries are kept in a *store*, which decides how long they live[^POS-65175] and which you can exchange, because applications want different things here ([ADR 266](../../../architecture%20docs/adrs/ADR%20266%20-%20The%20cache%20middleware%20passes%20data%20to%20its%20store,%20and%20the%20store%20decides%20how%20to%20cache.md)).[^POS-22554]

[^POS-65175]: **POS-65175.** How long entries of the cache live and how they are grouped must be decided by the store, and not by the cache. *Scope:* Every store. The cache decides which reads it answers, the key of each, and that only a read that has completed is stored.
[^POS-22554]: **POS-22554.** The cache must keep its entries in a store that an application can exchange. *Scope:* The cache of Prisma ORM, for example for one that uses Redis.

## The cache keeps only the reads that you mark

You mark a read with an annotation at the end of the call. All other reads go to the database.[^POS-85980] The cache is a package of its own, which you install: `@prisma/orm-extension-middleware-cache`. This web server caches the ten newest users of a country:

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

On SQL databases, a call of the ORM client is kept as a whole. If there is an entry, the client sends no statement. A query of the query builder can be marked, too, and its rows are kept.[^POS-590463] Only a read that was completed is stored.[^POS-928615]

[^POS-590463]: **POS-590463.** The cache must keep the result of a marked call of the ORM client as a whole, and the rows of a marked query of the query builder. *Scope:* SQL databases, because on MongoDB neither can be marked. If there is an entry for a call, the client sends no statement.
[^POS-928615]: **POS-928615.** The cache must store the result of a read only if the read was completed. *Scope:* Every marked read. One that failed, or whose rows the application has stopped reading, isn't stored.

Mark a read only if old rows do no harm for a while, because a write can miss an entry, which then stays until its time is over.[^POS-920161] The cache gains most with a read that is sent often, and for which you can easily name each write that changes its rows. A marked read may return old rows, also if a decision rests on them, such as a payment on a balance.

[^POS-920161]: **POS-920161.** An application should have the cache keep only reads of which old rows do no harm for a while. *Scope:* Every read. A write can miss an entry, which then stays until its time is over, so a decision such as a payment on a balance must not rest on a marked read. The cache gains most with a read that is sent often and for which each write that changes its rows is easy to name.

Raw SQL can't have an annotation, so it can't be cached.[^POS-15760] On a write, `cacheAnnotation` is a type error.[^POS-55350]

[^POS-15760]: **POS-15760.** A query in raw SQL can't have an annotation. *Scope:* Every raw statement on SQL databases. *Explained in:* [Runtime and middleware](../runtime-and-middleware.md#middleware-can-stop-rewrite-or-answer-a-query), [Writing a middleware](writing-middleware.md#an-annotation-tells-a-middleware-something-about-one-query)
[^POS-55350]: **POS-55350.** An annotation must be refused on a kind of query for which it isn't meant, by TypeScript and at run time. *Scope:* Every annotation, such as `cacheAnnotation` on a write. The check at run time is for code without types. *Explained in:* [Runtime and middleware](../runtime-and-middleware.md#middleware-can-stop-rewrite-or-answer-a-query), [Writing a middleware](writing-middleware.md#an-annotation-tells-a-middleware-something-about-one-query)

## If rows depend on the user, the cache key must name the user

If the rows of a read depend on the user or the customer in any way, write a key that names them, and any other value on which the rows depend, such as a page number.[^POS-426060] The cache looks only at the key. If the key doesn't name the user, the first one who asks fills the entry, and all others get their rows.[^POS-17502] With the key `profile`, everybody would see the profile of whoever came first. `profile-42` is right.

[^POS-17502]: **POS-17502.** If the rows of a cached read depend on the user or the tenant, the key has to name this user or tenant. *Scope:* Every key, whether it is computed or named in the annotation, because one user or tenant (one customer of a multi-tenant application) otherwise gets the rows of another. A computed key contains the parameters, so it is enough if the application itself writes the user or the tenant into the query as a parameter. A condition that middleware adds doesn't protect a cached read: a call of the ORM client is answered before there is a statement, and the computed key may lack the condition. The annotation then has to name a key that contains the user or the tenant. The cache's option `deriveKey` can't replace this: it isn't used for a call of the ORM client, nor if the annotation names a key. *Explained in:* [Runtime and middleware](../runtime-and-middleware.md#middleware-alone-cant-enforce-a-rule-for-every-query), [Writing a middleware](writing-middleware.md#answers-from-middleware-can-be-wrong-in-transactions-or-on-dedicated-connections)

**This is also so in a multi-tenant application whose middleware keeps the data of customers apart,** by adding a condition for the present customer to each query. If one customer has filled the entry `newest-orders`, the next one gets the orders of the first.[^POS-17502] The cache answers a call of the ORM client before there is a statement, so the condition isn't added at all.[^POS-52851] For a query of the query builder, it is added, but the cache still answers with what it has under this key. The key has to be `newest-orders-` with the id of the customer.

[^POS-52851]: **POS-52851.** A middleware must be able to answer a whole call of the ORM client, and the client must then send no statement for it. *Scope:* The ORM client on SQL databases, with the hook `intercept.onActivity`. On MongoDB, a middleware answers a single statement. *Explained in:* [Glossary](../../glossary.md#interceptor), [Runtime and middleware: The runtime takes every plan through the same steps](../runtime-and-middleware.md#the-runtime-takes-every-plan-through-the-same-steps), [Runtime and middleware: You add middleware to check, log or cache your queries](../runtime-and-middleware.md#you-add-middleware-to-check-log-or-cache-your-queries), [Runtime and middleware: Middleware can stop, rewrite or answer a query](../runtime-and-middleware.md#middleware-can-stop-rewrite-or-answer-a-query), [Runtime and middleware: Middleware alone can't enforce a rule for every query](../runtime-and-middleware.md#middleware-alone-cant-enforce-a-rule-for-every-query), [Writing a middleware: Some hooks observe, and others change or answer a statement](writing-middleware.md#some-hooks-observe-and-others-change-or-answer-a-statement), [Writing a middleware: To refuse a statement, use `beforeEncode`, and to log it, `activityEnded`](writing-middleware.md#to-refuse-a-statement-use-beforeencode-and-to-log-it-activityended)

If you give no key, the cache computes one from the contract, and from the statements that the read would send, with their parameters.[^POS-38878] Two requests with the same computed key share an entry. If you have written the customer into the query yourself, as in `where({ customerId })`, the key contains them, and this is enough.[^POS-17502] But for a call of the ORM client, the key may lack a condition or a value that only a middleware adds ([ADR 271](../../../architecture%20docs/adrs/ADR%20271%20-%20The%20runtime%20middleware%20observes%20a%20tree%20of%20activities,%20each%20started,%20ended%20and%20finalized.md)). It is safer to write a key that names the customer in each case.[^POS-516026]

[^POS-38878]: **POS-38878.** The hash of a statement must be computed from the contract's storage hash, the text and the parameters, and not show in which way the query was written. *Scope:* The hash that can serve as the key of a cached result. On MongoDB, the command takes the place of the text and the parameters. SQL that differs only in spaces or in upper and lower case has another hash. *Explained in:* [Plans, and new ways to write a query](../queries/plans.md#a-package-can-add-its-own-way-to-write-queries), [Writing a middleware](writing-middleware.md#a-middleware-keeps-its-state-in-the-activitys-context)
[^POS-516026]: **POS-516026.** An application whose middleware adds a condition for the tenant should write a key that names the tenant for each cached read, and not rely on the computed key. *Scope:* SQL databases, for example a multi-tenant application that keeps the data of its customers apart. For a call of the ORM client, the computed key may lack a condition or a value that only a middleware adds. For a query of the query builder, the condition is added, but with a key that the application has written, the cache returns what it has under this key. *Explained in:* [Writing a middleware](writing-middleware.md#middleware-alone-cant-keep-the-data-of-tenants-apart)

A key that you write has three more traps:

- **It belongs to one query and one method.** If `first()` and `all()` share a key, one of them fails or returns the wrong value, because one expects a record and the other a list.[^POS-125328]
- **It stays the same when the contract changes.** After a deploy with a new column, a read can still find an entry without it, until its time is over. A computed key changes with the contract.[^POS-509648] The [README of the package](../../../../packages/3-extensions/middleware-cache/README.md#cache-key-composition) describes the case.
- **It can appear in logs and in the store.** So it shouldn't contain personal data, such as an email address.[^POS-497121]

[^POS-125328]: **POS-125328.** A key that an application writes for the cache must belong to one query and one method. *Scope:* Every key in `cacheAnnotation`. If `first()` and `all()` share one, one of them fails or returns the wrong value.
[^POS-509648]: **POS-509648.** A key that an application writes stays the same when the contract changes, so after a deploy a read can still find an entry of the old form. *Scope:* Every key in `cacheAnnotation`, until the time of the entry is over. A computed key changes with the storage hash of the contract. An application that has to avoid it puts something into the key that changes with the contract.
[^POS-497121]: **POS-497121.** A key that an application writes for the cache shouldn't contain personal data, such as an email address. *Scope:* Every key in `cacheAnnotation`, because it can appear in logs and in the store. A computed key is a hash and shows nothing.

The option `deriveKey` changes how keys are computed, for example to begin each with a prefix. It isn't used for calls of the ORM client, or if you name a key. So it can't be used to keep the data of customers apart.[^POS-17502]

## The cache never answers a read in a transaction or on a dedicated connection

A *dedicated connection* is one that your code or an extension keeps for certain queries, such as those of one user. A marked read goes to the database there and in a transaction, too, and its result isn't kept[^POS-91226]:

[^POS-91226]: **POS-91226.** The cache must neither answer reads in a transaction or on a connection that somebody holds, nor store their results. *Scope:* Every read, also an annotated one. *Explained in:* [Glossary](../../glossary.md#dedicated-connection), [The extension for Supabase](../extensions/supabase.md#the-extension-sets-the-role-and-the-user-on-the-connection), [Runtime and middleware](../runtime-and-middleware.md#middleware-alone-cant-enforce-a-rule-for-every-query), [Extending the runtime](extending.md#no-query-may-run-without-the-user-that-your-extension-sets), [Writing a middleware](writing-middleware.md#answers-from-middleware-can-be-wrong-in-transactions-or-on-dedicated-connections)

- **In a transaction,** a read has to see the transaction's own changes, which others must not see yet.[^POS-85036]
- **On a dedicated connection,** as the extension for Supabase has one for the queries of a user, a setting such as a role can decide which rows come back.[^POS-66069] This concerns you if you use this extension, or if your code takes a connection from the runtime with `connection()`.

[^POS-85036]: **POS-85036.** A middleware that keeps results must neither answer a read in a transaction from them nor keep the result of such a read. *Scope:* Every middleware like the cache, because the read has to see the transaction's own changes, which others must not see yet. *Explained in:* [Runtime and middleware](../runtime-and-middleware.md#middleware-alone-cant-enforce-a-rule-for-every-query), [Writing a middleware](writing-middleware.md#answers-from-middleware-can-be-wrong-in-transactions-or-on-dedicated-connections)
[^POS-66069]: **POS-66069.** A result that was stored for one user must not reach another: a middleware that keeps results must leave out reads on a connection that somebody holds, unless it knows that no setting of the connection decides what they return. *Scope:* Every middleware like the cache. On Supabase, all queries for a user run on such a connection. *Explained in:* [Runtime and middleware](../runtime-and-middleware.md#middleware-alone-cant-enforce-a-rule-for-every-query), [Writing a middleware](writing-middleware.md#answers-from-middleware-can-be-wrong-in-transactions-or-on-dedicated-connections)

So if you tell the database in one of these ways for which customer a query runs, as row-level security needs it, nothing of these reads is cached.[^POS-91226] On Supabase, this is so for every read for a user ([The extension for Supabase](../extensions/supabase.md)).

## A write has to name the cache entries to remove

You name the keys in an annotation on the write, and the cache removes these entries only when nothing can undo the write any more.[^POS-70532] The cache doesn't work out by itself which entries a write concerns, so every write that can change the rows has to name them.[^POS-97741] When the server merges two users, for example, one of them is deleted, and may be in the list of the newest:

[^POS-70532]: **POS-70532.** The cache must remove the entries that a write names only when the write is finalized, and not if it was rolled back. *Scope:* Every write that carries `invalidateAnnotation`. If the outcome is unknown, it removes them, too. *Explained in:* [Runtime and middleware](../runtime-and-middleware.md#middleware-learns-when-a-statement-ends-and-when-its-outcome-is-final)

```ts
await db.transaction(async (tx) => {
  await tx.orm.public.Post.where({ userId: oldId }).updateAll({ userId: newId });
  await tx.orm.public.User.where({ id: oldId }).deleteFirst((meta) =>
    meta.annotate(invalidateAnnotation({ keys: [`newest-users-${country}`] })),
  );
});
```

The list also changes when a user is created. And if a user moves from Germany to France, two lists change, so this write names two keys.[^POS-508793] Your code has to read the old country first:

[^POS-508793]: **POS-508793.** A write that moves a record from one cached list to another has to name the keys of both. *Scope:* Every write that carries `invalidateAnnotation`, for example if a user moves to another country. The application reads the old value before the write.

```ts
const before = await db.orm.public.User.select('country').first({ id });
await db.orm.public.User.where({ id }).updateFirst({ country: 'FR' }, (meta) =>
  meta.annotate(
    invalidateAnnotation({ keys: [`newest-users-${before?.country}`, 'newest-users-FR'] }),
  ),
);
```

In the first example, the entries are removed when the transaction has committed. After a rollback, they stay. If the runtime can't know whether the write is stored, they are removed, because this costs one needless read at most.[^POS-70532] The entries are gone when your `await` returns, in a transaction that of `db.transaction`, because it waits for the store.[^POS-763826]

[^POS-763826]: **POS-763826.** When a write that names entries of the cache has returned, the store must have been asked to remove them and have answered. *Scope:* Every write that carries `invalidateAnnotation`. In a transaction, this is so when `db.transaction` returns, so a slow store holds up the call.

If the store can't remove an entry, only the log says so, because the write is stored already. The entry then stays until its time is over.[^POS-932127]

[^POS-932127]: **POS-932127.** If the store can't remove an entry that a write names, the write must succeed all the same, and only the log says so. *Scope:* Every write that carries `invalidateAnnotation`, because the write is stored already. The entry then stays until its time is over.

## Remove entries yourself only after the commit

With `await cache.invalidate({ keys: ['newest-users-DE'] })`, you remove entries yourself. You need this if a write can't carry the annotation, as a write in raw SQL or one of the ORM client on MongoDB, or if another program has changed the data.[^POS-500052]

[^POS-500052]: **POS-500052.** An application has to remove the entries of the cache itself, with `cache.invalidate`, if the write that makes them out of date can't carry `invalidateAnnotation`. *Scope:* A write in raw SQL, a write on MongoDB, and a change that another program has made.

In a transaction, call it after `db.transaction` has returned. Before the commit, another request could still read the old rows and store them again. Call it also if `db.transaction` fails with `RUNTIME.TRANSACTION_COMMIT_FAILED`, because the changes may be stored all the same.[^POS-450564]

[^POS-450564]: **POS-450564.** An application may call `cache.invalidate` for a transaction only after `db.transaction` has returned. *Scope:* SQL databases. Before the commit, another request could read the old rows and store them again. It also has to make the call if `db.transaction` fails with `RUNTIME.TRANSACTION_COMMIT_FAILED`, because the changes may be stored all the same (POS-62641).

If the store can't remove the entries, this call fails, so you learn of it.[^POS-390853]

[^POS-390853]: **POS-390853.** If the store can't remove the entries, `cache.invalidate` must fail. *Scope:* Every call by the application, which so learns of it. If a write names the entries, only the log says so.

You can't name an entry with a computed key here, because you don't see the key. It goes with its [group](#the-store-decides-how-long-cache-entries-live), if your store has groups, or when its time is over.[^POS-917656]

[^POS-917656]: **POS-917656.** An application can't remove an entry with a computed key by its key. *Scope:* Every read that is marked without a key, because nobody sees the computed one. The entry goes with its group, if the store has groups, or when its time is over.

## A read can't normally put outdated rows back into the cache

If an entry is removed while a read of it is running, the store refuses the rows of this read, as long as it remembers the removal, because they may be from before the write[^POS-93646]:

[^POS-93646]: **POS-93646.** The rows of a read must be stored only if the version of the key is still the same as when the read began. *Scope:* Every store, so that a slow read doesn't bring back old rows. In a store that groups entries, the versions of the groups that the read names must be the same, too.

| Request A, a read | Request B, a write |
| --- | --- |
| finds no entry, and gets version 3 of the key | |
| reads the old rows from the database | |
| | changes the rows and commits |
| | has the entry removed, and the store raises the version to 4[^POS-84796] |
| wants to store its rows for version 3, and the store refuses[^POS-93646] | |

[^POS-84796]: **POS-84796.** The store of a cache must keep a version for each key, and raise it each time a write or the application has the key removed. *Scope:* Every store, also for keys without an entry. It doesn't raise the version when an entry expires or makes room for another. One that groups entries also keeps a version for each group.

For this, the store keeps a version for each key, also for one without an entry, and each removal raises it. The store has this task, and not the cache, because all servers that share it have to agree on the number.[^POS-84796]

A read that takes longer than the store remembers a raised version can still store old rows. So a store has to remember it for as long as a read can take. The one that comes with the cache does so for the lifetime of an entry, which is a minute by default.[^POS-33497]

[^POS-33497]: **POS-33497.** A store has to remember a raised version for as long as a read can take. *Scope:* Every store. The one that comes with the cache remembers it for the lifetime of an entry, so a read that takes even longer can still store old rows.

## The store decides how long cache entries live

You give the cache its store when you create it.[^POS-22554] The one that is supplied keeps up to 1,000 entries for a minute each, in the memory of one process, and you can change both numbers:[^POS-43741]

[^POS-43741]: **POS-43741.** The store that comes with the cache must keep a limited number of entries for a fixed time. *Scope:* The store that `createInMemoryCacheStore` makes: 1000 entries for a minute, unless the application sets something else. It is in the memory of one process, and no other process sees it.

```ts
import { createCacheMiddleware, createInMemoryCacheStore } from '@prisma/orm-extension-middleware-cache';

const cache = createCacheMiddleware({
  store: createInMemoryCacheStore({ maxEntries: 10_000, ttlMs: 5 * 60_000 }),
});
```

Only the store has an option for the lifetime. If the cache or the annotation had one as well, the two could disagree.[^POS-65175]

**If your application runs on several servers, they need a store that they share,** for example one that uses Redis.[^POS-531511] Only the one in memory is supplied, so you write a shared one yourself, or take one that somebody else has written. With one store in each process, a removal reaches only one of them, and the others go on with the old rows until these expire.

[^POS-531511]: **POS-531511.** An application that runs in several processes and uses the cache needs a store that all of them share. *Scope:* Every application with the cache. The supplied store is in the memory of one process, so a removal would reach only one, and the others would go on with the old rows until these expire. Prisma ORM supplies no shared store.

**If the store fails during a read, the read fails, too,** even if the database has already answered and only keeping the rows fails. So if a shared store is down, the pages with marked reads are down as well.[^POS-206664]

[^POS-206664]: **POS-206664.** If the store of the cache fails, a marked read fails, too, so the pages with marked reads are only as available as the store. *Scope:* Every marked read, also if the database has already answered and only keeping the rows fails. The cache doesn't turn to the database instead.

A store can also group entries, for example by tags.[^POS-65175] You name the groups on a read, as in `cacheAnnotation({ meta: { tags: ['users'] } })`, and in the same way on a write or in `cache.invalidate`. The cache passes `meta` on without looking at it.[^POS-253942] The supplied store has no groups. It refuses a removal with `meta`, because one that silently does nothing would be worse, and it then removes none of the keys that stand beside it either.[^POS-924070] On a write, only the log says so.

[^POS-253942]: **POS-253942.** The cache must pass `meta`, by which a store can group entries, on to the store without looking at it. *Scope:* Every annotation of the cache and every `cache.invalidate`.
[^POS-924070]: **POS-924070.** A store that can't act on a `meta` with which it is asked to remove entries must refuse the removal, and remove none of the keys beside it either. *Scope:* Every store without groups, such as the supplied one, because a removal that silently does nothing would be worse. If a write carries it, only the log says so.

If you write a store, [ADR 266](../../../architecture%20docs/adrs/ADR%20266%20-%20The%20cache%20middleware%20passes%20data%20to%20its%20store,%20and%20the%20store%20decides%20how%20to%20cache.md) has all of its duties. Above all, it compares the version and stores the value in one step.[^POS-346822] It raises the version of every key that it is asked to remove, and of the groups.[^POS-84796] It remembers a raised version for as long as a read can take.[^POS-33497] And it gives back values with their types, which plain JSON doesn't do for a `Date` or a `bigint`.[^POS-142283]

[^POS-346822]: **POS-346822.** A store must compare the version and store the value in one step. *Scope:* Every store, so that no removal of the same key can fall between the two, for example one script on a server such as Redis.
[^POS-142283]: **POS-142283.** A store must give back values with the types that they had when they were stored. *Scope:* Every store. One that writes values as text needs more than plain JSON, which loses the type of a `Date` or a `bigint`.

You could also write a cache of your own, because this one uses only the hooks and annotations that every middleware can use.[^POS-27326]

[^POS-27326]: **POS-27326.** The cache must be built from the hooks and annotations alone that every middleware can use. *Scope:* The cache of Prisma ORM, so that anybody can write another one.
