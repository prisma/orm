# Prisma 8 — Queries (Mongo)

> Load this guide when `db.ts` imports from `@prisma/orm-mongo/runtime`.

Shared concepts (result consumption, script teardown, cross-target pitfalls, capability gaps) live in [`queries.md`](./queries.md).

## Key Concepts

**Mongo** (`mongo({ contract, ... })` from `@prisma/orm-mongo/runtime`):

- **`db.orm.<root>`** — ORM. A root is the collection's name in the database: the `@@map` name, or else the model name. `User` with `@@map("users")` is `db.orm.users`; without it, `db.orm.User`. Same fluent chaining; `.where({ field: value })` object equality is the idiomatic filter form.
- **`db.query`** — typed aggregation-pipeline builder. Start with `db.query.from('<root>')`, chain `.match(...)` / `.project(...)` / `.group(...)` / `.lookup(...)`, terminal with `.build()`. Run via `(await db.runtime()).query(plan)` for anything that returns documents; `execute(plan)` is only for a write you want an affected count from, and it throws `RUNTIME.MONGO_STATISTICS_UNSUPPORTED` on a find or aggregate.

Reach for the ORM first; drop to `db.query` when the ORM can't express the shape. Lane choice is local — one query function picks one lane, not the whole app.

**Lane decision table:**

| Need | Choose | Why |
|---|---|---|
| Standard CRUD with reference relations | **ORM (`db.orm.<root>`)** | Collection-shaped; object `.where({ ... })`; `.create` / `.updateFirst` / `.deleteFirst` / `.upsert`. |
| Eager-load a reference relation | **ORM `.include('<relation>')`** | Lowers to `$lookup`; composes with `.where` / `.select` / `.orderBy` / `.limit`. |
| Polymorphic root (discriminated variants) | **ORM `.variant('<discriminator value>')`** | Narrows to the variant declaring that value and injects the discriminator filter. |
| Field-level Mongo updates (`$push`, `$inc`, dot-path `$set`) | **ORM `.updateFirst((f) => [f.field.inc(1)])`** | Field-accessor callback; plain-object `.updateFirst({ ... })` for whole-field replacement. |
| Aggregation pipeline (group, facet, `$lookup` with reshaping) | **Query builder (`db.query.from(...)`)** | Full pipeline surface; typed row shape through `.build()`. |
| Typed cross-collection join in a pipeline | **Query builder `.lookup((from) => from('users').on(...).as('author'))`** | `$lookup` with compile-time foreign-root checking. |
| Bulk writes with pipeline semantics | **Query builder write terminals** (`.insertOne`, `.updateMany`, `.findOneAndUpdate`, `.upsertOne`, …) | Filtered writes after `.match(...)`; plans execute through the runtime. |

## Workflow — ORM reads

The concept matches Postgres — `db.orm.<root>` returns a collection you compose method-by-method — but a root is the **collection's name**, not always the model's (`users` for a `User` with `@@map("users")`, as in these examples), and filters are usually **object equality**:

```typescript
// src/queries/users.ts — adjust the relative import to match file depth.
import { db } from '../prisma/db';

// All users.
const users = await db.orm.users.all();

// Single row by equality filter.
const alice = await db.orm.users.where({ email: 'alice@example.com' }).first();

// Projection, sort, pagination — same chaining as Postgres.
const recent = await db.orm.posts
  .select('title', 'authorId', 'createdAt')
  .orderBy({ createdAt: -1 })
  .limit(10)
  .all();
```

**Field names, not stored names.** The ORM names a field by its name in the contract, never by the key its documents store it under. A field declared `id ObjectId @id @map("_id")` is `id` in every ORM call and row, and documents store it as `_id`; passing `_id` to the ORM fails with `ORM.FIELD_UNKNOWN`, whose message names the field to use. The pipeline builder (`db.query`) works on documents, so it names stored names: `_id` there. A raw filter expression passed to the ORM's `.where(...)`, such as `MongoFieldFilter.eq('displayName', 'Ada')` or a `MongoExprFilter`, names fields too and is translated; one built for `db.query` names stored names, so do not pass it to the ORM.

**`.where(...)`** accepts a plain object whose keys are model field names and values are compared with equality (codec-aware — `ObjectId` fields accept string ids from the contract). Chain multiple `.where({ ... })` calls to AND-compose filters.

For operators the object form doesn't cover (`.in([...])`, range comparisons, nested logic), pass a `MongoFilterExpr` — today that means importing filter helpers such as `MongoFieldFilter` and `MongoOrExpr` from `@prisma/orm-mongo/query-ast/execution` (a gap in the database package; see *What Prisma 8 doesn't do yet* in [`queries.md`](./queries.md)). Prefer the object form whenever equality suffices.

**Embedded documents.** In the object form, an embedded document is compared whole: `.where({ address: { city: 'Paris' } })` matches only an address that is exactly `{ city: 'Paris' }`. To filter on one field of it, pass a dot path in a filter expression: `.where(MongoFieldFilter.eq('address.city', 'Paris'))`.

**`.with(fn)`.** `collection.with((q) => …)` calls the function with the collection and returns what it returns. When the function returns `undefined`, `null`, `false` or `''`, `.with` returns the collection unchanged. Any other result must be a collection or another object; a number or `true` throws `ORM.ARGUMENT_INVALID`. The compiler refuses a function that may return `0` or `true`, and one that returns nothing (a forgotten `return`). This is how an optional filter is written.

**Optional filters.** Put each filter that applies only when there is a value in `.with(...)`, described just above:

```typescript
import { MongoFieldFilter } from '@prisma/orm-mongo/query-ast/execution';

const { status, authorId, published, since } = input; // each may be undefined

const articles = await db.orm.articles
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
| `deleteMany({ where: { tenantId, id } })`, `id` required but typed optional | `if (id === undefined) throw …`, then `.where({ tenantId, id }).deleteAll()` |
| `deleteMany()` | `.where(all()).deleteAll()`, or `.where(all()).deleteAndCount()` for the number ([every document](#workflow--orm-writes)) |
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
const articles = await db.orm.articles.with((q) => conditions.length > 0 && q.where(MongoOrExpr.of(conditions))).all();
```

**Polymorphic roots.** When the contract declares variants on a model, narrow before querying. `.variant()` takes the discriminator value a variant declares (`"article"` from `@@base(Post, "article")`), not the variant's model name. Call it once, on the base collection; a second `.variant()` on a variant collection is refused:

```typescript
const articles = await db.orm.posts.variant('article').all();
const tutorials = await db.orm.posts.variant('tutorial').where({ authorId }).all();
```

**Sorting and pagination.** `.orderBy({ field: 1 | -1 })` (Mongo sort directions). `.limit(n)` maps to `$limit`; `.offset(n)` maps to `$skip`.

**`.first()` vs `.all()`.** `.first()` issues a limit-1 read; `.all()` returns every matching document. There is no `.first({ pk })` shorthand on Mongo — filter on the id field explicitly: `.where({ id }).first()`.

Mongo `.all()` returns the same `AsyncIterableResult` shape as Postgres — `await db.orm.users.all()` yields an array; see *Consuming the result* in [`queries.md`](./queries.md).

## Workflow — Eager-loading relations (`.include`)

Mongo reference relations eager-load through the same `.include('<relation>')` surface; the ORM lowers to `$lookup`:

```typescript
const posts = await db.orm.posts
  .include('author')
  .orderBy({ createdAt: -1 })
  .all();
// → Array<{ title, authorId, createdAt, author: { name, email, ... } }>
```

Relation names match the contract's `@relation` field names. `.include(...)` takes only the relation name: there is no refinement callback, so the included documents cannot be filtered, ordered or limited, and their own relations are not loaded. Only a reference relation on a single field can be included; an embedded relation is already part of the document, and naming one in `.include(...)` is a type error.

An include never changes which root documents a read returns:

- **No match.** A to-one relation reads as `null` and a to-many relation as `[]`. That is also what a root whose key is null or missing gets, or whose list of ids is empty.
- **Several matches for a to-one relation.** The row gets one of them, and which one is not defined. This can happen on the side of a one-to-one relation that does not hold the foreign key, such as `profile` on `User` when two profiles have the same `userId`: a MongoDB contract does not require that key to be unique.
- **Keeping it to one.** Put `@unique` on the foreign key field if the field is required. Not if it is optional: MongoDB counts a missing or null key as a value, so a second profile without a user could not be stored. For an optional field, use an index that leaves such documents out, which names the field as it is stored: `@@unique([userId], filter: "{\"userId\": {\"$type\": \"objectId\"}}")` for an `ObjectId?` field.

A relation over a list of ids is included from either side (`references/contract.md`, *Many-to-many on Mongo*). The related documents come in no promised order, not the order of the list, and an id whose document is gone is left out. Sort them in your code if the order matters.

A relation of a Prisma 6 schema that `contract emit` lists in the warning `PSL.PRISMA6_MONGO_RELATIONS_LEFT_OUT` is not in the contract, because its two fields never match in MongoDB. Use the two queries the warning gives, and do not add a cast to make `.include(...)` compile. Those queries load the related documents of one document. For a list, load all of them with one query, not one for each:

```typescript
import { MongoFieldFilter } from '@prisma/orm-mongo/query-ast/execution';

const sessions = await db.orm.sessions.all();
const userIds = [...new Set(sessions.map((s) => s.userId))]; // leave out null for an optional key
const users = await db.orm.users.where(MongoFieldFilter.in('id', userIds)).all();
const userById = new Map(users.map((u) => [u.id, u]));
```

## Workflow — ORM writes

The six writes, `updateFirst`, `updateAll`, `updateAndCount`, `deleteFirst`, `deleteAll` and `deleteAndCount`, and `upsert` require a preceding `.where(...)` with at least one condition, or [`.where(all())`](#workflow--orm-writes) to change every document with the four bulk ones; `.create` and `.createAll` need none. Updates accept either a partial document or a field-accessor callback for Mongo operators:

```typescript
// Create — returns the row with the generated `id` (stored as `_id`).
const user = await db.orm.users.create({
  name: 'Alice',
  email: 'alice@example.com',
  bio: null,
  address: null,
});

// Update one — plain object replaces top-level fields.
await db.orm.users.where({ id: user.id }).updateFirst({ bio: 'Writer' });

// Update one — field operations ($push, $inc, dot-path $set).
await db.orm.users
  .where({ id: user.id })
  .updateFirst((u) => [u.tags.push('admin'), u.loginCount.inc(1)]);

// Update many / delete many — iterate or count.
const updated = await db.orm.users
  .where({ bio: null })
  .updateAll({ bio: 'filled' });
for await (const row of updated) { /* each modified doc */ }

// Delete the first matching document.
await db.orm.users.where({ id: user.id }).deleteFirst();

// Upsert — stores `create` when nothing matches the filter, applies `update` when a document does.
await db.orm.users.where({ email: 'alice@example.com' }).upsert({
  create: { name: 'Alice', email: 'alice@example.com', bio: null, address: null },
  update: { bio: 'Editor' },
});
```

**The id of a new document.** `create`, `createAll`, `createAndCount` and the `create` half of `upsert` may leave out the field stored as `_id` when it is an `ObjectId`, which MongoDB fills, or when the schema generates it (`@onCreate(now())`). `now()` gives every document of one `createAll` or `createAndCount` the same id, and MongoDB refuses the second as a duplicate, so give the ids there. An id of any other type, such as `id String @id @map("_id")`, must be given: without it the call does not compile, and throws `ORM.FIELD_REQUIRED`. In an upsert whose filter is an equality on the id, `where({ id })`, the new document gets that id:

```typescript
// `id String @id @map("_id")`: name the id in the filter and in `create`.
await db.orm.countries.where({ id: 'nl' }).upsert({
  create: { id: 'nl', name: 'Netherlands' },
  update: { name: 'Netherlands' },
});
```

MongoDB refuses the write when `create` gives another id than the filter.

**Changing every document on purpose.** Say so with `.where(all())`, importing `all` from `@prisma/orm-mongo/orm`. It lets `updateAll`, `updateAndCount`, `deleteAll` and `deleteAndCount` change every document the other filters match; a later `.where` narrows it:

```typescript
import { all } from '@prisma/orm-mongo/orm';

await db.orm.sessions.where(all()).deleteAll();
await db.orm.articles.where(all()).updateAndCount({ status: 'archived' });
```

It does not choose a document for `updateFirst`, `deleteFirst` or `upsert`: the MongoDB ORM takes no `orderBy` before `updateFirst` or `deleteFirst`, so they would change any document, and `upsert` finds its document by the filter. Give those a condition that names the document. Do not add `.where(all())` to get past a refusal without checking that the code is meant to change every document, and do not write `.where(filter ?? all())`: when the fallback is taken, it says every document.

**A filter that came out empty is refused when the write runs.** After `.where({})`, or a filter object built from data with no fields, the six writes and `upsert` throw `ORM.WHERE_MISSING` before anything is sent. `.where({ tenantId }).where({})` still runs. A `.variant(...)` is not a filter: `.variant('bug').deleteAll()` and `.variant('bug').upsert(...)` are refused, and `.variant('bug').where(all()).deleteAll()` deletes every bug.

**Count-only terminals.** `.createAndCount(...)`, `.updateAndCount(...)`, `.deleteAndCount()` return numbers without re-reading full documents — useful for bulk operations where you only need the modified count.

**`Bson` fields.** Such a field holds any stored value; an `Unsupported("...")` field of a Prisma 6 schema is one.

- **Don't write back what you read.** A stored 64-bit integer in the safe-integer range, or a whole double, reads as a plain number. Writing that number back stores a 32-bit integer when it fits in one, and a double otherwise. So leave the field out of updates.
- **Inside an embedded document,** which is written as a whole, a value written without the field deletes it. Update the other keys by path: `.updateFirst((u) => [u('reading.label').set('x'), u('reading.count').inc(1)])`.
- **Use a path only where the embedded document exists.** MongoDB refuses the update where it is null, and where it is missing it stores a document with those keys alone. There, write the whole value.
- **To write a value yourself,** wrap the number in `Long` from `@prisma/orm-mongo/bson` or in `Double` from the `mongodb` driver. `create` must pass a required one.
- **For an `Unsupported` field,** the Prisma 6 client hid the value, so use `select` where a row leaves the application. `select` takes whole top-level fields: a field inside an embedded document stays in it, so remove that key from the object, or leave out the embedded document.

**What an upsert stores.** `.where(...).upsert({ create, update })` is one atomic command that returns the inserted or updated document. Filter on `id` or on fields with a unique index: without one, two simultaneous upserts can both insert.

- **No document matches:** it inserts `create`, and nothing from `update`. With `create: { count: 0 }` and `update: (u) => [u.count.inc(1)]`, the first call stores 0; write `count: 1` in `create` to count the first call. MongoDB also stores the equality values of the `.where(...)`. In `create`, give each field that the `.where(...)` names a value that the `.where(...)` finds, so that the next call finds the stored document. Leave out only an `id` that the schema or MongoDB generates, and only when the `.where(...)` fixes it: the document then gets that `id`. MongoDB refuses another. After a `.where(...)` on `address.city`, give the whole `address` in `create`, or the new one has only a city.
- **A document matches:** it applies `update` as `updateFirst` does, and nothing from `create`. One exception: with one `id` alone in the `.where(...)`, also as an `$in` with one value, an `update` that is not empty and a model that has another required field, a stored document with nothing but its `id` counts as new, and gets `create`. To find or create, pass `update: {}`, which changes nothing. As in `updateFirst`, `inc`, `mul`, `push`, `addToSet`, `pull` and `pop` work on an absent field and fail on a stored `null`, so put 0 or `[]` in `create`, not `null`, for a field that `update` operates on. `inc` and `mul` also fail when an integer goes past the 64-bit range. 
- **Refused in both cases:** a `push`, `addToSet` or `pull` value with a `$` key, such as `{ $each: [...] }`, throws `ORM.OPERATION_UNSUPPORTED` before anything is sent; so does `pull` with a regular expression, with a member named by a dot path, or with a document from a list of `Json` or `Bson`. In a list of embedded documents, `u.items.pull({ label: 'x' })` removes every item with that label.

**Simultaneous upserts.** `upsert` sends one command and never retries. When several calls insert the same new key at once, MongoDB lets the later ones update the document if the `.where(...)` is nothing but equality on exactly the unique key that clashed, `update` does not change it, and `upsert` adds no condition of its own. So `.where({ email })` with a unique `email` normally needs nothing more. In other cases a call can fail with the driver's `MongoServerError`, `code` 11000, whose `keyPattern` names the index. That can happen with a further condition, such as `.where({ id, count: 0 })`, through `.variant(...)`, with `id` alone when every other field of the model is optional and `update` is not empty, when `update` changes a field of the `.where(...)`, and when the calls give the same value for another unique index in `create`, such as the same `id` beside `.where({ email })`. Different ids there are no problem. Calling `upsert` again is then your choice, and after a race it succeeds if the stored document still meets the `.where(...)`. The same error can also mean that another document holds a unique value, that the document does not meet the further condition, or that another tool stored a field named `prisma_upsert_inserting` in it, a name that `upsert` reserves: rename that field. Then every new call fails too, so limit the attempts. Test the error's `code` and not its class: `instanceof MongoServerError` is false when the application has another copy of the driver than Prisma.

**To look before you update, use `create`.** `upsert` updates whatever document it finds, also one that another call has just inserted. When that matters, as for an account that may belong to somebody else, create the document and read it when that fails:

```typescript
async function openAccount(id: string, owner: string) {
  try {
    return await db.orm.accounts.create({ id, owner, balance: 0 });
  } catch (error) {
    const duplicate = error instanceof Error && 'code' in error && error.code === 11000;
    if (!duplicate) throw error;
  }
  const found = await db.orm.accounts.where({ id }).first();
  if (found?.owner !== owner) throw new Error(`Account ${id} belongs to somebody else`);
  // The owner is in the filter too, because the document can change after the read. Then this returns null.
  return db.orm.accounts.where({ id, owner }).updateFirst((u) => [u.balance.inc(1)]);
}
```

**Upsert + dot-path.** The `update` callback of an upsert cannot use a dot path yet. Set the whole field, `u.address.set({ ... })`, or use `.updateFirst((u) => [u('address.city').set('Lyon')])`, which inserts nothing when no document matches.

**One operation per field in an update callback.** `[u.tags.push('a'), u.tags.push('b')]` throws `ORM.ARGUMENT_INVALID` before anything is sent, and so does `[u.tags.push('a'), u.tags.pull('b')]`. What to write instead:

- **You can compute the combined result.** Return one operation: `u.loginCount.inc(3)` for `inc(1)` and `inc(2)`, or `u.tags.set([...])` when you know the whole list. `set` also overwrites what another client added since you read the list.
- **Two different changes**, such as `push` and `pull`. Send a second update, but not after an `upsert`, because it would also change a document that the `upsert` has just inserted: see below. The two are then separate writes, and another client can read or change the document between them.
- **Several items to add to a list.** Add them in one atomic command with the query builder, whose `push` and `addToSet` take a list as `{ $each: [...] }`:

```typescript
import { ObjectId } from '@prisma/orm-mongo/bson';
import { MongoParamRef } from '@prisma/orm-mongo/value';

// ORM, refused: u.memberIds.push(firstId), u.memberIds.push(secondId)
const items = [firstId, secondId].map((id) => new MongoParamRef(new ObjectId(id)));
const runtime = await db.runtime();
await runtime.execute(
  db.query
    .from('teams')
    .match((f) => f._id.eq(new ObjectId(teamId)))
    .updateOne((f) => [f.memberIds.push({ $each: items })]),
);
```

In an `upsert`, return one combined operation where there is one, such as `inc(3)`, or the last of two `set`: the `upsert` then stays one atomic command. Only where there is none, as with several `push` or `addToSet`, or `inc` with `mul`, replace the `upsert`: update the document first, and create it only when there was none. Give `create` the values of the `upsert`'s `create` and those of its `where`, which an `upsert` stores by itself; for a list that the `where` searches for one item, give a list that contains the item. If you leave out the `id` here, the new document gets another one, and each run creates one more:

```typescript
// ORM, refused: db.orm.users.where({ id }).upsert({
//   create: { email, tags: ['new'] },
//   update: (u) => [u.tags.push('returning'), u.tags.push('trial')],
// })
const runtime = await db.runtime();
const [existing] = await runtime.query(
  db.query
    .from('users')
    .match((f) => f._id.eq(new ObjectId(id)))
    .findOneAndUpdate((f) => [f.tags.push({ $each: ['returning', 'trial'] })]),
);
if (existing === undefined) await db.orm.users.create({ id, email, tags: ['new'] });
```

`_id` is always unique. When the filter is on another field without a unique index, two callers at once can each create a document. With a unique key, the second `create` fails with the driver's `MongoServerError`, `code` 11000; run both steps again to make the update. Two operations that cannot share one update, such as `inc` and `mul`, need a second update: send it only when there was a document.

The query builder differs from the ORM:

- **It sends each value as it is given**, where the ORM converts it for the field. Give the value MongoDB stores: an `ObjectId` or a `UUID` (both from `@prisma/orm-mongo/bson`), not its text, or a `Date`. Inside `$each`, wrap one in `new MongoParamRef(...)`, as above, because the type of `$each` accepts no bare `ObjectId`. Items of `String[]`, `Int32[]` and `Bool[]` need neither. For any other type, name the field's codec, which converts the value as the ORM does: `new MongoParamRef(5, { codecId: 'mongo/double@1' })` for a `Double[]`. The ids are in the generated `contract.json`. Give an embedded document as a plain object, with the same rules for each of its values. A `match` on the text of an `ObjectId` or a `Uuid` finds no document. Text pushed to an `ObjectId[]` is refused by the collection's validator; where the collection has none, as with a contract read from a Prisma 6 schema, it is stored as text, and reading that document through Prisma then fails.
- **It takes stored names**: `f._id` for a field declared `id ObjectId @id @map("_id")`.
- **It fills no generated fields.** Set a field such as `updatedAt` yourself, in the same callback: `f.updatedAt.set(new Date())`.
- **It knows no variants.** After `.variant('bug')`, the ORM changes bugs only. Add the discriminator to `match`, such as `.match((f) => f.kind.eq('bug'))`. Name a field that only the variant declares with `f.rawPath('labels')`: `f.labels` does not compile there.
- **`updateOne` and `updateMany` return no document.** `runtime.execute(...)` gives `{ affectedRows }`; `runtime.query(...)` gives the driver's counts, such as `matchedCount`, instead. Where you use the document that `updateFirst` returns, run `.findOneAndUpdate((f) => [...], { returnDocument: 'after' })` with `runtime.query(...)`; it has stored names. In place of `updateAndCount` or `updateAll`, run `updateMany`, and read the documents afterwards if you need them.

**Linking documents through a list of ids.** There is no `connect`. Change the list, with one operation on it in each update. To link several documents at once, use the query builder's `addToSet` with `$each`, in the form shown above for `push`: `push` would store an id that is already there a second time.

```typescript
await db.orm.posts.where({ id: postId }).updateFirst((p) => [p.tagIDs.addToSet(tagId)]); // link
await db.orm.posts.where({ id: postId }).updateFirst((p) => [p.tagIDs.pull(tagId)]);     // unlink
```

When the other model keeps a list too, as every many-to-many relation of a Prisma 6 schema does (`contract emit` lists them in the warning `PSL.PRISMA6_MONGO_ID_LISTS_NOT_SYNCED`), make the same change there: `db.orm.tags.where({ id: tagId }).updateFirst((t) => [t.postIDs.addToSet(postId)])`. Otherwise the include from the tag, and Prisma 6 code that is still running, does not see the link, without an error. These are two writes, so a failure in between leaves the lists different; both are safe to repeat. Deleting a document does not remove its id from any list. An include ignores such an id; to clean up, `db.orm.posts.where({ tagIDs: tagId }).updateAndCount((p) => [p.tagIDs.pull(tagId)])`.

### Deletes and key changes that other documents depend on

Prisma 8 performs no `onDelete` or `onUpdate` on MongoDB: a delete succeeds and leaves every document that refers to the deleted one as it is. When the contract source is a Prisma 6 `schema.prisma`, the Prisma 6 client did more, also where the schema writes no action. `contract emit` lists what it did in the warning `PSL.PRISMA6_MONGO_REFERENTIAL_ACTIONS_NOT_APPLIED`.

**Deleting a document that others refer to.** Before you write or port a delete:

1. In that list, find every `onDelete` entry that names the model you delete from, such as `Post.author (User)`: posts refer to a user through `Post.author`. Do the same for each model whose documents a `Cascade` deletes. When a `SetNull` clears a key that an `onUpdate` entry names, such as `Reply.comment (Comment.authorId)`, take that action too: clearing the key changes the value it refers to.
2. When a relation refers to an optional field and the document has no value there, skip the relation: nothing refers to the document. Never pass that `null` to `where` or `MongoFieldFilter.in`, because it matches every document without a key, and a delete would remove them all. For a key of several fields, skip it when any of them is `null`. `renameTeam` below shows this.
3. Check every `Restrict` and `NoAction` you found before you change anything, at every level. Prisma 6 refuses the delete for both, even when the document that refers would be deleted as well: a task with a subtask blocks the delete of their project.
4. Then change the related documents, those furthest from the deleted one first: delete them for `Cascade`, set their key to `null` for `SetNull`. Delete the document itself last, so that after a failure you can run the delete again.

For example, these are the lines of the warning for a delete of a user:

```text
onDelete: Cascade: Post.author (User), Attachment.post (Post), Audit.user (User)
onDelete: Restrict: Hold.user (User)
onDelete: NoAction: Report.post (Post)
onDelete: SetNull (the Prisma 6 default): Comment.author (User)
onDelete: Restrict (the Prisma 6 default): Invoice.user (User)
```

`Audit` and `Hold` are marked `@@ignore`, so they are not in `db.orm`: read and change their documents with raw commands, which take the names and values as MongoDB stores them.

```typescript
import { ObjectId } from '@prisma/orm-mongo/bson';
import {
  MongoFieldFilter,
  RawAggregateCommand,
  RawDeleteManyCommand,
} from '@prisma/orm-mongo/query-ast/execution';

async function deleteUser(id: string): Promise<void> {
  // Prisma 6 throws for a missing document; Prisma 8 deletes nothing and reports no error.
  if (!(await db.orm.User.where({ id }).first())) {
    throw new Error(`There is no user ${id}`);
  }
  const posts = await db.orm.Post.where({ authorId: id }).select('id').all();
  const postIds = posts.map((post) => post.id);

  // Every check comes before the first change.
  if (await db.orm.Invoice.where({ userId: id }).first()) {
    throw new Error(`User ${id} has invoices`);
  }
  if (await db.orm.Report.where(MongoFieldFilter.in('postId', postIds)).first()) {
    throw new Error(`A post of user ${id} has reports`);
  }
  const runtime = await db.runtime();
  const holds = new RawAggregateCommand('Hold', [
    { $match: { userId: new ObjectId(id) } },
    { $limit: 1 },
  ]);
  if (await runtime.query(db.query.rawCommand(holds)).first()) {
    throw new Error(`User ${id} is on hold`);
  }

  await db.orm.Attachment.where(MongoFieldFilter.in('postId', postIds)).deleteAndCount();
  // Only the posts that were checked: a post added since may have reports.
  await db.orm.Post.where(MongoFieldFilter.in('id', postIds)).deleteAndCount();
  const audits = new RawDeleteManyCommand('Audit', { userId: new ObjectId(id) });
  await runtime.execute(db.query.rawCommand(audits));
  await db.orm.Comment.where({ authorId: id }).updateAndCount({ authorId: null });
  await db.orm.User.where({ id }).deleteAndCount();
}
```

**Changing a value that others refer to.** Look for the `onUpdate` entries that name the field, such as `Member.team (Team.slug)`. Here the document itself comes first, not last: the field is unique, so a value that is taken is refused before anything else changed. Read the old value before that, because the related documents hold it, and let the update match it, with `updateFirst`, which returns `null` when nothing matched. In this example, `Member.team` is `Cascade`, `Domain.team` is `Restrict`, and `slug` is optional:

```typescript
async function renameTeam(id: string, slug: string): Promise<void> {
  const team = await db.orm.Team.where({ id }).first();
  if (!team) {
    throw new Error(`There is no team ${id}`);
  }
  // Nothing refers to a team without a slug.
  const oldSlug = team.slug ?? null;
  if (oldSlug !== null && (await db.orm.Domain.where({ teamSlug: oldSlug }).first())) {
    throw new Error(`Team ${id} has a domain`);
  }

  // Only while the old slug is still there: after another rename, no member has it any more.
  if (!(await db.orm.Team.where({ id, slug: oldSlug }).updateFirst({ slug }))) {
    throw new Error(`Team ${id} was changed or deleted at the same time`);
  }
  if (oldSlug !== null) {
    await db.orm.Member.where({ teamSlug: oldSlug }).updateAndCount({ teamSlug: slug });
  }
}
```

For `SetNull`, write `null` in the last step. When a `Cascade` writes a key that another `onUpdate` entry names, follow that entry too, and check its `Restrict` first.

**What this can't prevent.** Each step is a write of its own, so a failure between two of them leaves the work half done. A delete can be run again. A change of value can't, because the document no longer holds the old value: repair the related documents by hand, from the old value. A MongoDB transaction would keep the steps together, but this client cannot start one yet (pitfall 7 below). With or without one, a post that another client adds at the same moment can be left pointing at a user that is gone, and a member added with the old slug keeps it.

**`@updatedAt` moves.** Every update of a related document through Prisma 8, for a `SetNull` too, also sets its `@updatedAt` field; Prisma 6 leaves it alone.

## Workflow — Aggregates

The Mongo ORM does not expose `.aggregate(...)` / `.groupBy(...)`. Express aggregations through **`db.query`** — the pipeline builder — with `.group(...)` and accumulator helpers:

```typescript
import { ObjectId } from '@prisma/orm-mongo/bson';
import { acc } from '@prisma/orm-mongo/query-builder';

const runtime = await db.runtime();
const plan = db.query
  .from('posts')
  .match((f) => f.authorId.eq(new ObjectId(authorId)))
  .group((f) => ({
    _id: f.kind,
    postCount: acc.count(),
    latest: acc.max(f.createdAt),
  }))
  .sort({ postCount: -1 })
  .build();

const byKind = await runtime.query(plan);
```

Import `acc` and expression helpers (`fn`) from `@prisma/orm-mongo/query-builder` when building computed pipeline stages (as `examples/mongo-demo/src/server.ts` does).

## Workflow — Query builder (`db.query`)

The concept: `db.query.from('<root>')` starts a typed aggregation-pipeline chain over documents, so it names each field by its stored name (`_id` for a field declared `id … @map("_id")`). Terminal methods produce a `MongoQueryPlan`; run it through the runtime with `query(plan)` (an `AsyncIterableResult` of documents — `await` it for an array):

```typescript
// src/queries/analytics.ts
import { ObjectId } from '@prisma/orm-mongo/bson';
import { acc, fn } from '@prisma/orm-mongo/query-builder';
import { db } from '../prisma/db';

const runtime = await db.runtime();

// Read pipeline — match, project, sort, limit.
const plan = db.query
  .from('posts')
  .match((f) => f.authorId.eq(new ObjectId(authorId)))
  .sort({ createdAt: -1 })
  .limit(10)
  .project('title', 'authorId', 'createdAt')
  .build();
const recent = await runtime.query(plan);

// Cross-collection join ($lookup).
const withAuthor = db.query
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
const rows = await runtime.query(withAuthor);
```

**Filters — `.match(...)`.** Callback form: `.match((f) => f.status.eq('active'))`. Filters AND-compose across chained `.match(...)` calls. Field accessors support property access (`f.email`), callable dot paths (`f('address.city').eq('NYC')`), and `f.rawPath('path')` for migration/backfill paths outside the current contract.

**Write terminals on the builder.** After `.from('users')` or `.from('users').match(...)`, use insert/update/delete terminals. Write plans run through `query(plan)` too (one result row carrying the driver's response — the inserted ids, or the document `findOneAndUpdate` returns); reach for `execute(plan)` only on an `update*` / `delete*` plan when all you want is the affected count (any other command kind throws `RUNTIME.MONGO_STATISTICS_UNSUPPORTED`):

```typescript
const inserted = await runtime.query(
  db.query.from('users').insertOne({ name: 'Alice', email: 'a@e.com', bio: null }),
);

const { affectedRows } = await runtime.execute(
  db.query
    .from('users')
    .match((f) => f.name.eq('Alice'))
    .updateMany((f) => [f.bio.set('filled')]),
);

const [updated] = await runtime.query(
  db.query
    .from('users')
    .match((f) => f.email.eq('a@e.com'))
    .findOneAndUpdate((f) => [f.bio.set('updated')], { returnDocument: 'after' }),
);
```

Update callbacks return arrays of field operations (`.set`, `.inc`, `.push`, `.pull`, …). Pipeline-style updates use `f.stage.set(...)` inside an aggregation chain, then `.updateMany()` with no callback.

**Plans vs ORM.** The ORM's `.create` / `.updateFirst` / `.all` issue queries directly. Don't pass ORM collections to `runtime.query` / `runtime.execute` — those entry points are for `db.query` plans (and migration/runtime internals).

## Workflow — Prepared statements (`db.prepare`)

The concept: `db.prepare(declaration, (p) => plan)` builds a query-builder plan or an ORM read once and runs it many times with different values. The declaration names each parameter's codec (`{ email: 'mongo/string@1' }`, or `{ codecId: 'mongo/string@1', nullable: true }` to allow `null`); unknown codec ids fail to compile. The callback receives one placeholder per name and puts it where a value goes: filter operators (`eq`, `in`, …), update operators (`set`, `push`, …), insert documents, `fn.literal(p.x)`, and `limit` / `skip` (with a codec whose input is a number, such as `mongo/int32@1`). Each run encodes the value with the declared codec. Preparing opens no connection; run the handle against `await db.runtime()`:

```typescript
const byAuthor = await db.prepare(
  { authorId: 'mongo/objectId@1', take: 'mongo/int32@1' },
  (p) =>
    db.query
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
  db.orm.users.where({ email: p.email }).include('posts').limit(p.take).prepared.all(),
);
const users = await byEmail.query(await db.runtime(), { email: 'alice@example.com', take: 5 }).toArray();
```

In an ORM read, a placeholder goes in `limit`, `offset`, a scalar field's value in an object-form `where`, or the operand of a comparison (`$eq`, `$ne`, `$gt`, …) or an item of `$in` / `$nin` on a scalar field in a filter-expression `where`. Its codec must be the field's codec (the element codec on a list field, where it matches one item), and it may be nullable only on a nullable field that is not a list. Anything else (another operator, `$expr`, a value object, a whole list) throws `ORM.ARGUMENT_INVALID` when the `where` is built. ORM writes cannot be prepared; a write on a collection whose `where` holds a placeholder throws `ORM.ARGUMENT_INVALID`. `first()` and `firstOrThrow()` set the limit to 1, so a declared `limit` placeholder there throws `RUNTIME.PREPARE_UNUSED_PARAM`. Design: [ADR 318](../../../docs/architecture%20docs/adrs/ADR%20318%20-%20MongoDB%20prepared%20statements.md).

## Common Pitfalls (Mongo)

1. **Reaching for the lower-level lane when the ORM would have done.** Default to the ORM; drop to `db.query` only for shapes the ORM can't express.
2. **Using `.all()` when you wanted one row.** Use `.where({ ... }).first()` — not `.all()`.
3. **Calling `.updateFirst()` / `.deleteFirst()` without `.where()`.** Mutations other than `.create` / `.createAll` require a filter with a condition; one without throws `ORM.WHERE_MISSING` when it runs. To change every document, write `.where(all())` before `updateAll`, `updateAndCount`, `deleteAll` or `deleteAndCount`.
4. **Guessing the ORM root.** It is the `@@map` name, or else the model name exactly as written: `db.orm.users` for a `User` with `@@map("users")`, `db.orm.User` without. The keys of `roots` in `contract.json` list them.
5. **Expecting Postgres-style lambda `.where((u) => u.email.eq(...))` on ORM.** Prefer object equality `.where({ email: '...' })`; richer operators need `MongoFilterExpr` helpers (a gap in the database package today).
6. **Two operations on one field in an update callback.** `[u.tags.push('a'), u.tags.push('b')]` throws; see *One operation per field* in [Workflow — ORM writes](#workflow--orm-writes).
7. **Expecting `db.transaction(...)`.** The Mongo package does not expose it today. Multi-document atomicity requires MongoDB transactions on a replica set via the driver — not yet wrapped in the Prisma 8 database package. Route to *What Prisma 8 doesn't do yet* / `references/feedback.md` if the user needs this.
8. **Trying to use `db.sql`.** There is no `db.sql` on Mongo.
9. **Trying to `db.execute(plan)` directly, or reading documents with `execute`.** Run query-builder plans via `(await db.runtime()).query(plan)`. `execute(plan)` resolves statistics only and throws `RUNTIME.MONGO_STATISTICS_UNSUPPORTED` for a find or aggregate.
10. **Expecting ORM `.aggregate(...)` / `.groupBy(...)`.** Use `db.query.from(...).group(...).build()` instead.

## Reference Files

- Example queries under [`examples/mongo-demo/src/server.ts`](https://github.com/prisma/orm/blob/main/examples/mongo-demo/src/server.ts) — ORM reads, `.include`, `.variant`, and pipeline DSL via `db.query`.
- Integration tests under `examples/mongo-demo/test/` (`blog.test.ts`, `crud-lifecycle.test.ts`, `query-builder-writes.test.ts`).
- Query builder README under `packages/2-mongo-family/5-query-builders/query-builder/README.md`.
- ORM collection surface under `packages/2-mongo-family/5-query-builders/orm/src/collection.ts`.

## Checklist

- [ ] Used the collection names as ORM roots: the `@@map` name, or else the model name.
- [ ] Chose the right lane (ORM by default; `db.query` for shapes the ORM doesn't express).
- [ ] Used `.where({ ... }).first()` for single-row reads — not `.all()`.
- [ ] Checked each required value before the query, and wrote each optional filter inside `.with(...)`: `value !== undefined && …`, or `value && …` for text and dates where a blank means no filter.
- [ ] Used `.where(all())` only where the code is meant to change every document.
- [ ] Ran query-builder plans via `(await db.runtime()).query(plan)`; used `execute(plan)` only for an affected count on a write.
- [ ] For a query run many times with different values, used `db.prepare(...)` and ran the handle against `await db.runtime()`.
- [ ] For aggregations, used `db.query.from(...).group(...)` rather than a non-existent ORM `.aggregate(...)`.
- [ ] Did NOT confabulate `db.transaction`, `db.sql`, or ORM `.aggregate(...)` — routed to *What Prisma 8 doesn't do yet* / `references/feedback.md` instead.
- [ ] Did NOT use the lower-level builder for something the ORM cleanly expresses.
