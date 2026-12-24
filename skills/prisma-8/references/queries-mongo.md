# Prisma 8 — Queries (Mongo)

> Load this guide when `db.ts` imports from `@prisma/orm-mongo/runtime`.

Shared concepts (result consumption, script teardown, cross-target pitfalls, capability gaps) live in [`queries.md`](./queries.md).

## Key Concepts

**Mongo** (`mongo({ contract, ... })` from `@prisma/orm-mongo/runtime`):

- **`db.orm.<Model>`** — ORM, by model name (`db.orm.User`, `db.orm.Post`), as on Postgres but without a namespace. Same fluent chaining; `.where({ field: value })` object equality is the idiomatic filter form.
- **`db.mql`** — typed aggregation-pipeline builder, by collection name. Start with `db.mql.from('<collection>')`, chain `.match(...)` / `.project(...)` / `.group(...)` / `.lookup(...)`, terminal with `.build()`. It only builds a plan.
- **`db.query(plan)`** — runs a plan and returns its documents. **`db.execute(plan)`** is only for an update or delete you want a count from, and it throws `RUNTIME.MONGO_STATISTICS_UNSUPPORTED` on any other command. Both connect the client if needed.
- **`db.raw.collection('<collection>')`** — commands sent as written, by collection name.
- **`db.transaction(async (tx) => …)`** — stores the changes to several documents, or none. See [*Transactions*](#workflow--transactions).

A model `User` with `@@map("users")` is `db.orm.User` in the ORM and `'users'` in `db.mql` and `db.raw`. A contract written in TypeScript can name its own `roots`; `db.orm` then has those names. An older `contract.json` keeps its collection names in `db.orm` until the next `contract emit`; the keys of `roots` in `contract.json` are what `db.orm` has.

Reach for the ORM first; drop to `db.mql` when the ORM can't express the shape. Lane choice is local — one query function picks one lane, not the whole app.

**Lane decision table:**

| Need | Choose | Why |
|---|---|---|
| Standard CRUD with reference relations | **ORM (`db.orm.<Model>`)** | Collection-shaped; object `.where({ ... })`; `.create` / `.updateFirst` / `.deleteFirst` / `.upsert`. |
| Eager-load a reference relation | **ORM `.include('<relation>')`** | Lowers to `$lookup`; composes with `.where` / `.select` / `.orderBy` / `.limit`. |
| Polymorphic model (discriminated variants) | **ORM `.variant('<discriminator value>')`** | Narrows to the variant declaring that value and injects the discriminator filter. |
| Field-level Mongo updates (`$push`, `$inc`, dot-path `$set`) | **ORM `.updateFirst((f) => [f.field.inc(1)])`** | Field-accessor callback; plain-object `.updateFirst({ ... })` for whole-field replacement. |
| Aggregation pipeline (group, facet, `$lookup` with reshaping) | **Query builder (`db.mql.from(...)`)** | Full pipeline surface; typed row shape through `.build()`. |
| Typed cross-collection join in a pipeline | **Query builder `.lookup((from) => from('users').on(...).as('author'))`** | `$lookup` with compile-time checking of the foreign collection and its fields. |
| Bulk writes with pipeline semantics | **Query builder write terminals** (`.insertOne`, `.updateMany`, `.findOneAndUpdate`, `.upsertOne`, …) | Filtered writes after `.match(...)`; run the plan with `db.query` or `db.execute`. |

## Workflow — ORM reads

The concept matches Postgres: `db.orm.<Model>` returns a collection you compose method-by-method. Filters are usually **object equality**:

```typescript
// src/queries/users.ts — adjust the relative import to match file depth.
import { db } from '../prisma/db';

// All users.
const users = await db.orm.User.all();

// Single row by equality filter.
const alice = await db.orm.User.where({ email: 'alice@example.com' }).first();

// Projection, sort, pagination — same chaining as Postgres.
const recent = await db.orm.Post
  .select('title', 'authorId', 'createdAt')
  .orderBy({ createdAt: -1 })
  .limit(10)
  .all();
```

**Field names, not stored names.** The ORM names a field by its name in the contract, never by the key its documents store it under. A field declared `id ObjectId @id @map("_id")` is `id` in every ORM call and row, and documents store it as `_id`; passing `_id` to the ORM fails with `ORM.FIELD_UNKNOWN`, whose message names the field to use. The pipeline builder (`db.mql`) works on documents, so it names stored names: `_id` there. A raw filter expression passed to the ORM's `.where(...)`, such as `MongoFieldFilter.eq('displayName', 'Ada')` or a `MongoExprFilter`, names fields too and is translated; one built for `db.mql` names stored names, so do not pass it to the ORM.

**`.where(...)`** accepts a plain object whose keys are model field names and values are compared with equality (codec-aware — `ObjectId` fields accept string ids from the contract). Chain multiple `.where({ ... })` calls to AND-compose filters.

For operators the object form doesn't cover (`.in([...])`, range comparisons, nested logic), pass a `MongoFilterExpr` — today that means importing filter helpers such as `MongoFieldFilter` and `MongoOrExpr` from `@prisma/orm-mongo/query-ast/execution` (a gap in the database package; see *What Prisma 8 doesn't do yet* in [`queries.md`](./queries.md)). Prefer the object form whenever equality suffices.

**Embedded documents.** In the object form, an embedded document is compared whole: `.where({ address: { city: 'Paris' } })` matches only an address that is exactly `{ city: 'Paris' }`. To filter on one field of it, pass a dot path in a filter expression: `.where(MongoFieldFilter.eq('address.city', 'Paris'))`.

**`.with(fn)`.** `collection.with((q) => …)` calls the function with the collection and returns what it returns. When the function returns `undefined`, `null`, `false` or `''`, `.with` returns the collection unchanged. Any other result must be a collection or another object; a number or `true` throws `ORM.ARGUMENT_INVALID`. The compiler refuses a function that may return `0` or `true`, and one that returns nothing (a forgotten `return`). This is how an optional filter is written.

**Optional filters.** Put each filter that applies only when there is a value in `.with(...)`, described just above:

```typescript
import { MongoFieldFilter } from '@prisma/orm-mongo/query-ast/execution';

const { status, authorId, published, since } = input; // each may be undefined

const articles = await db.orm.Article
  .where({ tenantId })
  .with((q) => status !== undefined && q.where({ status }))
  .with((q) => authorId !== undefined && q.where({ authorId }))
  .with((q) => published !== undefined && q.where({ published }))
  .with((q) => since && q.where(MongoFieldFilter.gte('createdAt', since)))
  .all();
```

You may also write `input.status` in place of a destructured `status`: TypeScript keeps the check on `input.status` inside `q.where(...)`, because MongoDB filters are objects, not callbacks.

Which test to write (the value the test lets through is the one the filter uses, so `''` is a value under the first test and no filter under the second):

- **`value !== undefined && …` is always right.** It keeps `null`, `''`, `0` and `false` as values to filter by, as Prisma 7 did. Use it for identifiers, numbers and booleans.
- **`value && …`** is the short form for text and dates where a blank means "no filter". The compiler refuses it for a number and for an optional boolean.
- **`flag === true && …`** is for an optional boolean that decides whether to add another filter.

**A filter may not hold `undefined`.** Prisma 7 left such a field out. Here `.where({ status })` with `status` undefined throws `ORM.ARGUMENT_INVALID` when it runs, and does not compile when the type shows it. The same holds for a key of an embedded document, an item of a list, and the value of a filter expression, because the driver would send `undefined` as `null`, which also matches documents that do not have the field. Choose by what the value means:

- **Required:** check it before the query, and stop when it is missing.
- **Optional filter:** `.with(...)`. There is no `Prisma.skip`.
- **Documents that have no value:** pass `null`, which matches a `null` or missing field.

The compile error reads: "this value may be undefined; if it is required, check it before the query; if the filter is optional, use with(), which then matches more documents; to match documents that have no value, pass null".

**Never put a required value in `.with(...)`.** Prisma 7's `deleteMany({ where: { tenantId, id } })` deleted every document the tenant had when `id` was `undefined`, and so would `.where({ tenantId }).with((q) => id !== undefined && q.where({ id })).deleteAll()`. That is why an `undefined` value is now refused: check `id` before the query.

Coming from Prisma 7, with each optional filter in `.with(...)` as described above:

| Prisma 7 | Prisma 8 (MongoDB) |
| --- | --- |
| `deleteMany({ where: { tenantId, id } })`, `id` required but typed optional | `if (id === undefined) throw …`, then `.where({ tenantId, id }).deleteAll()`; if other documents refer to these, see [*What replaces `onDelete`*](#what-replaces-ondelete) |
| `deleteMany()` | `.where(all()).deleteAll()`, or `.where(all()).deleteAndCount()` for the number ([every document](#workflow--orm-writes)); if other documents refer to these, see [*What replaces `onDelete`*](#what-replaces-ondelete) |
| `where: { authorId: null }` | `.where({ authorId: null })` |
| `where: { tenantId, status, authorId }`, the last two optional | `.where({ tenantId })`<br>`.with((q) => status !== undefined && q.where({ status }))`<br>`.with((q) => authorId !== undefined && q.where({ authorId }))` |
| `published` (boolean or `undefined`) | `.with((q) => published !== undefined && q.where({ published }))` |
| `where: { createdAt: { gte: since, lte: until } }` | `.with((q) => since && q.where(MongoFieldFilter.gte('createdAt', since)))`<br>`.with((q) => until && q.where(MongoFieldFilter.lte('createdAt', until)))` |
| `status: { in: statuses }` | `.with((q) => statuses && q.where(MongoFieldFilter.in('status', statuses)))` |
| `tags: { has: tag }` | `.with((q) => tag && q.where({ tags: tag }))` (one item matches a list that holds it) |
| `address: { is: { city } }`, `city` optional | `.with((q) => city !== undefined && q.where(MongoFieldFilter.eq('address.city', city)))`; Prisma 7 then also required an address, which `.where(MongoFieldFilter.neq('address', null))` keeps |
| `OR: [{ title }, { slug }]`, each optional | the code below |

```typescript
import { MongoFieldFilter, MongoOrExpr } from '@prisma/orm-mongo/query-ast/execution';

const conditions = [
  ...(title !== undefined ? [MongoFieldFilter.eq('title', title)] : []),
  ...(slug !== undefined ? [MongoFieldFilter.eq('slug', slug)] : []),
];
const articles = await db.orm.Article.with((q) => conditions.length > 0 && q.where(MongoOrExpr.of(conditions))).all();
```

**Polymorphic models.** When the contract declares variants on a model, narrow before querying. `.variant()` takes the discriminator value a variant declares (`"article"` from `@@base(Post, "article")`), not the variant's model name. Call it once, on the base collection; a second `.variant()` on a variant collection is refused:

```typescript
const articles = await db.orm.Post.variant('article').all();
const tutorials = await db.orm.Post.variant('tutorial').where({ authorId }).all();
```

**Sorting and pagination.** `.orderBy({ field: 1 | -1 })` (Mongo sort directions). `.limit(n)` maps to `$limit`; `.offset(n)` maps to `$skip`.

**`.first()` vs `.all()`.** `.first()` issues a limit-1 read; `.all()` returns every matching document. There is no `.first({ pk })` shorthand on Mongo — filter on the id field explicitly: `.where({ id }).first()`.

Mongo `.all()` returns the same `AsyncIterableResult` shape as Postgres — `await db.orm.User.all()` yields an array; see *Consuming the result* in [`queries.md`](./queries.md).

## Workflow — Eager-loading relations (`.include`)

Mongo reference relations eager-load through the same `.include('<relation>')` surface; the ORM lowers to `$lookup`:

```typescript
const posts = await db.orm.Post
  .include('author')
  .orderBy({ createdAt: -1 })
  .all();
// → Array<{ title, authorId, createdAt, author: { name, email, ... } }>
```

Relation names match the contract's `@relation` field names. `.include(...)` takes only the relation name: there is no refinement callback, so the included documents cannot be filtered, ordered or limited, and their own relations are not loaded. Only a reference relation on a single field can be included; an embedded relation is already part of the document, and naming one in `.include(...)` is a type error.

## Workflow — ORM writes

The six writes, `updateFirst`, `updateAll`, `updateAndCount`, `deleteFirst`, `deleteAll` and `deleteAndCount`, and `upsert` require a preceding `.where(...)` with at least one condition, or [`.where(all())`](#workflow--orm-writes) to change every document with the four bulk ones; `.create` and `.createAll` need none. Updates accept either a partial document or a field-accessor callback for Mongo operators:

```typescript
// Create — returns the row with the server-assigned `id` (stored as `_id`).
const user = await db.orm.User.create({
  name: 'Alice',
  email: 'alice@example.com',
  bio: null,
  address: null,
});

// Update one — plain object replaces top-level fields. Returns the document after the change, or null when none matches.
await db.orm.User.where({ id: user.id }).updateFirst({ bio: 'Writer' });

// Update one — field operations ($push, $inc, dot-path $set).
await db.orm.User
  .where({ id: user.id })
  .updateFirst((u) => [u.tags.push('admin'), u.loginCount.inc(1)]);

// Update many / delete many — iterate or count.
const updated = await db.orm.User
  .where({ bio: null })
  .updateAll({ bio: 'filled' });
for await (const row of updated) { /* each modified doc */ }

// Delete the first matching document.
await db.orm.User.where({ id: user.id }).deleteFirst();

// Upsert — stores `create` when nothing matches the filter, applies `update` when a document does.
await db.orm.User.where({ email: 'alice@example.com' }).upsert({
  create: { name: 'Alice', email: 'alice@example.com', bio: null, address: null },
  update: { bio: 'Editor' },
});
```

**Changing every document on purpose.** Say so with `.where(all())`, importing `all` from `@prisma/orm-mongo/orm`. It lets `updateAll`, `updateAndCount`, `deleteAll` and `deleteAndCount` change every document the other filters match; a later `.where` narrows it:

```typescript
import { all } from '@prisma/orm-mongo/orm';

await db.orm.Session.where(all()).deleteAll();
await db.orm.Article.where(all()).updateAndCount({ status: 'archived' });
```

It does not choose a document for `updateFirst`, `deleteFirst` or `upsert`: the MongoDB ORM takes no `orderBy` before `updateFirst` or `deleteFirst`, so they would change any document, and `upsert` finds its document by the filter. Give those a condition that names the document. Do not add `.where(all())` to get past a refusal without checking that the code is meant to change every document, and do not write `.where(filter ?? all())`: when the fallback is taken, it says every document.

**A filter that came out empty is refused when the write runs.** After `.where({})`, or a filter object built from data with no fields, the six writes and `upsert` throw `ORM.WHERE_MISSING` before anything is sent. `.where({ tenantId }).where({})` still runs. A `.variant(...)` is not a filter: `.variant('bug').deleteAll()` and `.variant('bug').upsert(...)` are refused, and `.variant('bug').where(all()).deleteAll()` deletes every bug.

**Count-only terminals.** `.createAndCount(...)`, `.updateAndCount(...)`, `.deleteAndCount()` return numbers without re-reading full documents — useful for bulk operations where you only need the count. An update counts the documents that matched, whether or not they changed, so 0 means that no document matched; `db.execute(plan)` counts the same way.

**What an upsert stores.** `.where(...).upsert({ create, update })` is one atomic command that returns the inserted or updated document. Filter on `id` or on fields with a unique index: without one, two simultaneous upserts can both insert.

- **No document matches:** it inserts `create`, and nothing from `update`. With `create: { count: 0 }` and `update: (u) => [u.count.inc(1)]`, the first call stores 0; write `count: 1` in `create` to count the first call. MongoDB also stores the equality values of the `.where(...)`. Give a field that the `.where(...)` names the same value in `create`, or leave it out: with another value, the filter does not find the stored document, and the next call stores a second one or fails with a duplicate-key error. An `id` other than the filter's is refused by MongoDB. After a `.where(...)` on `address.city`, give the whole `address` in `create`, or the new one has only a city.
- **A document matches:** it applies `update` as `updateFirst` does, and nothing from `create`. To find or create, pass `update: {}`, which changes nothing. As in `updateFirst`, `inc`, `mul`, `push`, `addToSet`, `pull` and `pop` fail on a stored `null`, so put 0 or `[]` in `create`, not `null`, for a field that `update` operates on. A `push`, `addToSet` or `pull` value with a `$` key, such as `{ $each: [...] }`, throws `ORM.OPERATION_UNSUPPORTED`; so does `pull` with a regular expression.

With a unique index, an upsert that loses a race is sent once more and updates the document, so do not add your own retry (in a transaction it is not sent again: a lost race is a `WriteConflict`, which the retry loop in [*Transactions*](#workflow--transactions) handles); a duplicate-key error (code 11000) that reaches you usually means that another document holds the value of another unique field.

**One operation per field.** An upsert `update` callback that returns two operations on one field, such as `[u.tags.push('a'), u.tags.push('b')]`, throws `ORM.ARGUMENT_INVALID`. Return one operation with the combined result, such as `inc(3)`, or `set` with the whole list if you know it. Otherwise push one item in the upsert and each other one with an `.updateFirst(...)` after it, which are separate writes.

**Upsert + dot-path.** The `update` callback of an upsert cannot use a dot path yet. Set the whole field, `u.address.set({ ... })`, or use `.updateFirst((u) => [u('address.city').set('Lyon')])`.

## Workflow — Transactions

`db.transaction(async (tx) => …)` stores every write sent on `tx`, or none of them. It commits when the callback returns and resolves with its result. When the callback throws, nothing is stored and the call rejects with that error. `tx` has `orm`, `mql`, `raw`, `enums`, `prepare`, `query` and `execute`, typed as on `db`; a prepared handle runs in the transaction when you pass it `tx`.

```typescript
await db.transaction(async (tx) => {
  const taken = await tx.orm.Product.where({ id: from }).updateFirst((p) => [p.stock.inc(-1)]);
  const given = await tx.orm.Product.where({ id: to }).updateFirst((p) => [p.stock.inc(1)]);
  if (taken === null || given === null) throw new Error('No such product');
});
```

**Check that each document was there, and throw if not.** `updateFirst` and `deleteFirst` return `null` when nothing matches, where Prisma 6 threw. Without the check, the example takes stock from one product and gives it to none. For an update or delete plan, check `affectedRows` of `tx.execute(plan)` in the same way.

**One document needs no transaction.** One `create`, `updateFirst`, `deleteFirst` or `upsert` is atomic, with its embedded documents. Writes to several documents (`createAll`, `updateAll`, `deleteAll` and their `AndCount` forms) are atomic for each document only.

**The server must be a replica set or a sharded cluster,** as Atlas clusters are. A standalone server refuses the first statement with `DRIVER.TRANSACTION_UNSUPPORTED`. A replica set of one member is enough for development; the [error reference](https://github.com/prisma/orm/blob/main/docs/reference/error-reference.md#drivertransaction_unsupported) has the steps.

**Mistakes to avoid,** the likeliest first:

1. **`db` instead of `tx` in the callback, or in a function it calls.** Nothing refuses it. The write is not part of the transaction and stays after a rollback. On a document the transaction changed, it waits until the server ends the transaction, after 60 seconds by default; the transaction is then lost and the stray write is stored, once more on each attempt of a retry loop. When a transaction hangs or a change is stored several times, look for the `db` call before you add retries.
2. **A call on `tx` without `await`.** The transaction can commit without it, and the other writes are stored. `createAll`, `updateAll`, `deleteAll` and `all` send nothing until they are awaited, and give no error. Other calls reject with `RUNTIME.TRANSACTION_CLOSED` when they come too late.
3. **Emails, payments and other calls that cannot be undone in the callback.** A rollback does not undo them, and a second run repeats them. Do them after `db.transaction(...)` has resolved. If one then fails, the transaction stays stored, so record work that must not be lost as a document in the transaction.
4. **Catching a failed statement and going on.** Any statement that MongoDB refuses ends the transaction. If the callback returns anyway, the call rejects and nothing is stored. Where a duplicate is expected, use `upsert`, or read first.
5. **`db.transaction(...)` inside a transaction.** That is a second, independent transaction, whose writes stay when the outer one is rolled back. A function that takes part in its caller's transaction takes `tx`. A compile error that `MongoClient` is missing `invalidated` means that `db` was passed to it:

   ```typescript
   import type { MongoTransactionContext } from '@prisma/orm-mongo/runtime';

   async function createUser(tx: MongoTransactionContext<Contract>, input: NewUser) { /* writes through tx */ }

   await db.transaction((tx) => createUser(tx, input));
   ```

**Running a transaction again.** When two transactions change the same document, MongoDB refuses one of them with `WriteConflict` (code 112), which Prisma 6 reported as `P2034`. Prisma runs the callback once and leaves a second run to you. Use this loop as it is. It repeats only when MongoDB says that a second run can help, so not after a duplicate key, and not when the first run may have been stored:

```typescript
function canRunAgain(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if ('hasErrorLabel' in error && typeof error.hasErrorLabel === 'function') {
    if (error.hasErrorLabel('UnknownTransactionCommitResult')) return false;
    if (error.hasErrorLabel('TransientTransactionError')) return true;
  }
  return canRunAgain(error.cause);
}

async function withRetries<T>(run: () => Promise<T>, attempts = 5): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (attempt === attempts || !canRunAgain(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 20 * 2 ** attempt));
    }
  }
}

await withRetries(() => db.transaction(async (tx) => { /* … */ }));
```

When the call rejects with `RUNTIME.TRANSACTION_COMMIT_FAILED`, `error.cause.code` says what happened: with `DRIVER.TRANSACTION_ROLLED_BACK`, nothing was stored; with any other `cause`, the transaction may have been stored, so read the data before you run it again.

**Coming from Prisma 6:**

| Prisma 6 | Prisma 8 on MongoDB |
| --- | --- |
| `prisma.$transaction(async (tx) => …)` | `db.transaction(async (tx) => …)` |
| `tx.x.update(…)` or `tx.x.delete(…)`, which throws `P2025` when nothing matches | `updateFirst(…)` or `deleteFirst()`, and throw if it returns `null` |
| `prisma.x.delete(…)` or `deleteMany(…)` of documents that others refer to, also when their relation names no `onDelete` | The steps in [*What replaces `onDelete`*](#what-replaces-ondelete) |
| `prisma.$transaction([a, b])` | The callback form, with each call awaited on `tx` |
| `timeout`, `maxWait` | None. Prisma 6 stopped a callback after 5 seconds by default; now only the server's limit applies, 60 seconds by default |
| `isolationLevel` | None, and Prisma 6 had none on MongoDB either |
| `Prisma.TransactionClient` | `MongoTransactionContext<Contract>` |
| `P2034` | `WriteConflict` (112), and the loop above |
| `prisma.$transaction` inside a callback | The same as `db.transaction` inside a callback: mistake 5 |

### What replaces `onDelete`

Prisma 8 never carries out `onDelete` on MongoDB. A relation without `onDelete` had a default in Prisma 6: Restrict when required, SetNull when optional. Port that too. Write the steps in a transaction, in the retry loop above, and delete the user first, so that no other transaction can change it in the meantime:

```typescript
await withRetries(() =>
  db.transaction(async (tx) => {
    const deleted = await tx.orm.User.where({ id }).deleteFirst();
    if (deleted === null) throw new Error('No such user');
    // Cascade:
    await tx.orm.Post.where({ authorId: id }).deleteAndCount();
    // SetNull instead: await tx.orm.Post.where({ authorId: id }).updateAndCount({ authorId: null });
    // Restrict instead: if ((await tx.orm.Post.where({ authorId: id }).first()) !== null) throw new Error('The user has posts');
  }),
);
```

For `deleteMany`, and when other models refer to the posts, go on level by level with the ids that `deleteAll()` returns. Finding none is not an error:

```typescript
import { MongoFieldFilter } from '@prisma/orm-mongo/query-ast/execution';

const users = await tx.orm.User.where({ status: 'closed' }).deleteAll();
const posts = await tx.orm.Post.where(MongoFieldFilter.in('authorId', users.map((user) => user.id))).deleteAll();
await tx.orm.Comment.where(MongoFieldFilter.in('postId', posts.map((post) => post.id))).deleteAndCount();
```

This alone does not stop another client from adding a post at the same time: both transactions commit, and the post has no user. They conflict only if adding a post also changes the user. So give the user a field for that, `postsVersion Int`, and increment it wherever the code gives a user a post, whether it creates the post or moves it from another user:

```typescript
await withRetries(() =>
  db.transaction(async (tx) => {
    const author = await tx.orm.User.where({ id: authorId }).updateFirst((u) => [u.postsVersion.inc(1)]);
    if (author === null) throw new Error('No such user');
    await tx.orm.Post.create({ title, authorId });
  }),
);
```

One of the two then gets a write conflict, runs again and sees what the other stored (tried on a replica set, not on a sharded cluster). A post needs such a field too when comments refer to it. The field protects only if every program that gives a user a post increments it, also a Prisma 6 application that still writes to the same database. So move the deletion to Prisma 8 only when the code that creates posts has moved too. The cost: posts added to one user at the same time now conflict as well, and when the loop runs out of attempts, the call rejects with `WriteConflict`.

MongoDB contracts have no `@default`, so pass `postsVersion: 0` when you create a user. The migration that adds the field sets it to 0 in existing users.

Prisma 8 carries out no `onUpdate` either, where Prisma 6 cascaded by default. When code changes a field that other documents refer to, update those documents in the same transaction. A relation that refers to `_id` needs nothing, because MongoDB does not let you change `_id`.

## Workflow — Aggregates

The Mongo ORM does not expose `.aggregate(...)` / `.groupBy(...)`. Express aggregations through **`db.mql`** — the pipeline builder — with `.group(...)` and accumulator helpers:

```typescript
import { acc } from '@prisma/orm-mongo/query-builder';

const plan = db.mql
  .from('posts')
  .match((f) => f.kind.eq('article'))
  .group((f) => ({
    _id: f.kind,
    postCount: acc.count(),
    latest: acc.max(f.createdAt),
  }))
  .sort({ postCount: -1 })
  .build();

const byKind = await db.query(plan);
```

Import `acc` and expression helpers (`fn`) from `@prisma/orm-mongo/query-builder` when building computed pipeline stages (as `examples/mongo-demo/src/server.ts` does).

## Workflow — Query builder (`db.mql`)

The concept: `db.mql.from('<collection>')` starts a typed aggregation-pipeline chain over documents, so it takes the collection's name in the database and names each field by its stored name (`_id` for a field declared `id … @map("_id")`). Terminal methods produce a `MongoQueryPlan`; run it with `db.query(plan)` (an `AsyncIterableResult` of documents — `await` it for an array):

```typescript
// src/queries/analytics.ts
import { acc, fn } from '@prisma/orm-mongo/query-builder';
import { db } from '../prisma/db';

// Read pipeline — match, project, sort, limit.
const plan = db.mql
  .from('posts')
  .match((f) => f.kind.eq('article'))
  .sort({ createdAt: -1 })
  .limit(10)
  .project('title', 'authorId', 'createdAt')
  .build();
const recent = await db.query(plan);

// Cross-collection join ($lookup).
const withAuthor = db.mql
  .from('posts')
  .lookup((from) =>
    from('users')
      .on((local, foreign) => ({
        local: local.authorId,
        foreign: foreign._id,
      }))
      .as('author'),
  )
  .build();
const rows = await db.query(withAuthor);
```

**Two models in one collection.** `from(...)` refuses a collection that stores several root models, in `db.mql.from(...)` and inside `lookup(...)`, because nothing in its documents tells the models apart. The compiler error names them: `CollectionStoresSeveralModels<"Cat" | "Dog">`. Query each model through `db.orm`, build the command with `db.raw`, or add the `$lookup` as a stage with `.pipe(stage)`. Variants of one base model are not several root models: `from(...)` takes their collection and gives the base model's fields.

**Fields of type `ObjectId`.** In `db.mql` and `db.raw`, a value for one given as text, also an id a row returned, matches nothing and gives no error. Filter by it through the ORM, which converts it; otherwise use a prepared statement with the codec `mongo/objectId@1` for `db.mql`, or `new ObjectId(id)` from `@prisma/orm-mongo/bson` in `db.raw`.

**Filters — `.match(...)`.** Callback form: `.match((f) => f.status.eq('active'))`. Filters AND-compose across chained `.match(...)` calls. Field accessors support property access (`f.email`), callable dot paths (`f('address.city').eq('NYC')`), and `f.rawPath('path')` for migration/backfill paths outside the current contract.

**Write terminals on the builder.** After `.from('users')` or `.from('users').match(...)`, use insert/update/delete terminals. Write plans run through `db.query(plan)` too (one result row carrying the driver's response — the inserted ids, or the document `findOneAndUpdate` returns); reach for `db.execute(plan)` only on an `update*` / `delete*` plan when all you want is the count (any other command kind throws `RUNTIME.MONGO_STATISTICS_UNSUPPORTED`):

```typescript
const inserted = await db.query(
  db.mql.from('users').insertOne({ name: 'Alice', email: 'a@e.com', bio: null }),
);

const { affectedRows } = await db.execute(
  db.mql
    .from('users')
    .match((f) => f.name.eq('Alice'))
    .updateMany((f) => [f.bio.set('filled')]),
);

const [updated] = await db.query(
  db.mql
    .from('users')
    .match((f) => f.email.eq('a@e.com'))
    .findOneAndUpdate((f) => [f.bio.set('updated')], { returnDocument: 'after' }),
);
```

`affectedRows` counts the documents an update matched, plus one if `upsert: true` inserted a document, or the documents a delete removed. To know how many documents changed, run the update with `db.query(plan)` and read `modifiedCount` from its one row.

Update callbacks return arrays of field operations (`.set`, `.inc`, `.push`, `.pull`, …). Pipeline-style updates use `f.stage.set(...)` inside an aggregation chain, then `.updateMany()` with no callback.

**Plans vs ORM.** The ORM's `.create` / `.updateFirst` / `.all` issue queries directly. Don't pass ORM collections to `db.query` / `db.execute`: those run the plans that `db.mql` and `db.raw` build.

## Workflow — Prepared statements (`db.prepare`)

The concept: `db.prepare(declaration, (p) => plan)` builds a query-builder plan or an ORM read once and runs it many times with different values. The declaration names each parameter's codec (`{ email: 'mongo/string@1' }`, or `{ codecId: 'mongo/string@1', nullable: true }` to allow `null`); unknown codec ids fail to compile. The callback receives one placeholder per name and puts it where a value goes: filter operators (`eq`, `in`, …), update operators (`set`, `push`, …), insert documents, `fn.literal(p.x)`, and `limit` / `skip` (with a codec whose input is a number, such as `mongo/int32@1`). Each run encodes the value with the declared codec. Preparing opens no connection. Run the handle against `await db.runtime()`, or `tx` in a transaction; do not pass `db` itself, which compiles and then fails when it runs:

```typescript
const byAuthor = await db.prepare(
  { authorId: 'mongo/objectId@1', take: 'mongo/int32@1' },
  (p) =>
    db.mql
      .from('posts')
      .match((f) => f.authorId.eq(p.authorId))
      .sort({ createdAt: -1 })
      .limit(p.take)
      .build(),
);

const runtime = await db.runtime();
const recent = await byAuthor.query(runtime, { authorId: someHexId, take: 10 }).toArray();
```

An `updateOne`, `updateMany`, `deleteOne` or `deleteMany` plan gives a handle with `execute(runtime, params)` as well as `query`, resolving `{ affectedRows }`. `runtime.prepare(...)` on a `MongoRuntime` takes query-builder and raw plans only, not ORM reads. A declared name the plan never uses throws `RUNTIME.PREPARE_UNUSED_PARAM`; a placeholder in a `db.raw` command throws `RUNTIME.PREPARE_RAW_PLACEHOLDER`; a placeholder whose name, codec id or nullability the declaration does not give throws `RUNTIME.PREPARE_UNDECLARED_PARAM`; a missing value at run time, or one given as `undefined`, throws `RUNTIME.PREPARE_MISSING_PARAM` with the name in `meta.name`. `null` is a value, not "no filter": for an optional filter, prepare a second statement without it. A `db.raw` command with no placeholders can be prepared and is sent as written on each run.

ORM reads are prepared through `.prepared.all()`, `.prepared.first()` and `.prepared.firstOrThrow()`. The handle's `query(runtime, params)` returns what the ad-hoc read returns: a row stream, `Row | null`, or `Row` (rejecting with `RUNTIME.NO_ROWS` when nothing matches). It has no `execute`.

```typescript
const byEmail = await db.prepare({ email: 'mongo/string@1', take: 'mongo/int32@1' }, (p) =>
  db.orm.User.where({ email: p.email }).include('posts').limit(p.take).prepared.all(),
);
const users = await byEmail.query(await db.runtime(), { email: 'alice@example.com', take: 5 }).toArray();
```

In an ORM read, a placeholder goes in `limit`, `offset`, a scalar field's value in an object-form `where`, or the operand of a comparison (`$eq`, `$ne`, `$gt`, …) or an item of `$in` / `$nin` on a scalar field in a filter-expression `where`. Its codec must be the field's codec (the element codec on a list field, where it matches one item), and it may be nullable only on a nullable field that is not a list. Anything else (another operator, `$expr`, a value object, a whole list) throws `ORM.ARGUMENT_INVALID` when the `where` is built. ORM writes cannot be prepared; a write on a collection whose `where` holds a placeholder throws `ORM.ARGUMENT_INVALID`. `first()` and `firstOrThrow()` set the limit to 1, so a declared `limit` placeholder there throws `RUNTIME.PREPARE_UNUSED_PARAM`. Design: [ADR 318](../../../docs/architecture%20docs/adrs/ADR%20318%20-%20MongoDB%20prepared%20statements.md).

## Common Pitfalls (Mongo)

1. **Reaching for the lower-level lane when the ORM would have done.** Default to the ORM; drop to `db.mql` only for shapes the ORM can't express.
2. **Using `.all()` when you wanted one row.** Use `.where({ ... }).first()` — not `.all()`.
3. **Calling `.updateFirst()` / `.deleteFirst()` without `.where()`.** Mutations other than `.create` / `.createAll` require a filter with a condition; one without throws `ORM.WHERE_MISSING` when it runs. To change every document, write `.where(all())` before `updateAll`, `updateAndCount`, `deleteAll` or `deleteAndCount`.
4. **Mixing up model names and collection names.** `db.orm` takes the model's name (`db.orm.User`); `db.mql.from(...)`, `from(...)` inside `lookup`, and `db.raw.collection(...)` take the collection's name in the database (`'users'`).
5. **Expecting Postgres-style lambda `.where((u) => u.email.eq(...))` on ORM.** Prefer object equality `.where({ email: '...' })`; richer operators need `MongoFilterExpr` helpers (a gap in the database package today).
6. **Using `db` inside `db.transaction(async (tx) => …)`.** Send everything through `tx`, and pass `tx` to the functions the callback calls. See [*Transactions*](#workflow--transactions).
7. **Trying to use `db.sql`.** There is no `db.sql` on Mongo.
8. **Reading documents with `db.execute(plan)`, or building with `db.query`.** `db.mql` builds a plan and `db.query(plan)` runs it. `db.execute(plan)` resolves a count only and throws `RUNTIME.MONGO_STATISTICS_UNSUPPORTED` for anything but an update or delete.
9. **Expecting ORM `.aggregate(...)` / `.groupBy(...)`.** Use `db.mql.from(...).group(...).build()` instead.

## Reference Files

- Example queries under [`examples/mongo-demo/src/server.ts`](https://github.com/prisma/orm/blob/main/examples/mongo-demo/src/server.ts) — ORM reads, `.include`, `.variant`, and pipeline DSL via `db.mql`.
- Integration tests under `examples/mongo-demo/test/` (`blog.test.ts`, `crud-lifecycle.test.ts`, `query-builder-writes.test.ts`).
- Query builder README under `packages/2-mongo-family/5-query-builders/query-builder/README.md`.
- ORM collection surface under `packages/2-mongo-family/5-query-builders/orm/src/collection.ts`.

## Checklist

- [ ] Used model names in `db.orm` (`db.orm.User`) and collection names in `db.mql` and `db.raw` (`'users'`).
- [ ] Chose the right lane (ORM by default; `db.mql` for shapes the ORM doesn't express).
- [ ] Used `.where({ ... }).first()` for single-row reads — not `.all()`.
- [ ] Checked each required value before the query, and wrote each optional filter inside `.with(...)`: `value !== undefined && …`, or `value && …` for text and dates where a blank means no filter.
- [ ] Used `.where(all())` only where the code is meant to change every document.
- [ ] Ran query-builder plans with `db.query(plan)`; used `db.execute(plan)` only for the count of an update or delete.
- [ ] For a query run many times with different values, used `db.prepare(...)` and ran the handle against `await db.runtime()`, or against `tx` in a transaction.
- [ ] For aggregations, used `db.mql.from(...).group(...)` rather than a non-existent ORM `.aggregate(...)`.
- [ ] In a transaction: every call goes through `tx` and is awaited, each document that must exist is checked for `null`, and nothing in the callback reaches outside the database.
- [ ] Did NOT confabulate `db.sql` or ORM `.aggregate(...)` — routed to *What Prisma 8 doesn't do yet* / `references/feedback.md` instead.
- [ ] Did NOT use the lower-level builder for something the ORM cleanly expresses.
