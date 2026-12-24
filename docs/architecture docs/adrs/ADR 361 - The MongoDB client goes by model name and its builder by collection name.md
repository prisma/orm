# ADR 361 — The MongoDB client goes by model name and its builder by collection name

**Status:** Accepted
**Date:** 2026-12-24
**Domain:** MongoDB client, query builder and ORM
**Amends:** [ADR 174 — Aggregate roots and relation strategies](ADR%20174%20-%20Aggregate%20roots%20and%20relation%20strategies.md) (what `roots` is for)
**Related:** [ADR 342 — A name we add never hides or breaks a name a user or an extension chose](ADR%20342%20-%20A%20name%20we%20add%20never%20hides%20or%20breaks%20a%20name%20a%20user%20or%20an%20extension%20chose.md), [ADR 318 — MongoDB prepared statements](ADR%20318%20-%20MongoDB%20prepared%20statements.md), [ADR 353 — A variant model's collection is its base narrowed to the variant](ADR%20353%20-%20A%20variant%20model%27s%20collection%20is%20its%20base%20narrowed%20to%20the%20variant.md)

## At a glance

A model `User` is stored in the collection `users`:

```ts
await db.orm.User.where({ email }).first();                             // the ORM, by model name
const plan = db.mql.from('users').match((f) => f.age.gte(18)).build();  // the builder, by collection name
await db.query(plan);                                                   // runs a plan

const count = await db.orm.User.where({ id }).updateAndCount({ status: 'active' });
if (count === 0) throw new Error('No such user');                       // 1 for a user who is already active
```

In release 8.0 these were `db.orm.users`, `db.query.from('users')` and `(await db.runtime()).query(plan)`, and the count was 0 for a user who was already active.

## Context

Somebody who knows the PostgreSQL client writes `db.orm.public.User` and `db.query(plan)`, and expects `db.orm.User` on MongoDB, which has no schemas. There, `db.orm.User` was `undefined` and `db.query` was not a function. Nothing in how MongoDB works calls for the difference: Mongoose also queries through the model and derives the collection's name from it.

`db.orm` took its names from the contract's `roots`, which had one entry per collection. So `@@map`, which is about storage, changed application code. And when two models shared a collection, only the last one was in `db.orm`, without an error.

The MongoDB packages were Early Access in release 8.0, so their names could still change.

## Decision

**`db.orm` has one entry for each root model, under the model's name.** A root model has a collection, and is neither a variant (`base`) nor embedded (`owner`).

**An author does not name `roots`.** In release 8.0 a TypeScript contract could. `defineContract` now refuses the option, and says which name to use for each. PostgreSQL never had it, and nothing is left that it is for: it gave plural names, and it was the only way to reach two models in one collection. It gave one model a different name in each project. A root that named a variant got a collection without the variant's filter, so that deleting everything in it deleted every document of the base. One use has no replacement: leaving a model out of `db.orm`. That is accepted, because a name in `db.orm` gives no access that the rest of the client does not.

`roots` stays in `contract.json`, worked out from the models. A file emitted by 8.0 loads with whatever names it has, and `db.orm` serves them, except that `mongo()` refuses a root that names a variant.

**`db.mql` builds plans, by collection name.** It is named after MongoDB's query language, as `db.sql` is after SQL. The collection's name is what `$lookup` and the driver take. `db.raw.collection(...)` takes it too.

**`from(...)` refuses a collection that stores several root models,** when it compiles and when it runs. Nothing in a document says which model it belongs to, so its fields have no one type. The ORM, a raw command, or a `$lookup` stage given to `.pipe(stage)` reach those documents. On a polymorphic collection `from(...)` gives the fields of the base model.

**`db.mql` is what `mongoQuery({ context })` returns.** The function keeps its name, although it no longer matches: migration files call it, and nobody rewrites those.

**`db.query(plan)` and `db.execute(plan)` run a plan,** as on every other client.

**An update counts the documents that matched,** plus the one that `upsert: true` inserts. This holds for `updateAndCount`, `execute(plan)` and prepared statements. MongoDB reports matched and changed documents, so either was possible. The count of changed ones made "not found" and "nothing to change" look the same, as in the example. PostgreSQL, SQLite, our MySQL driver and Prisma 6 count what matched. `db.query(plan)` returns both numbers.

## Consequences

- Changing `@@map` does not change ORM code. It changes the builder's.
- Two models in one collection are both reachable through the ORM. Reading either still returns the documents of both, because nothing tells them apart.
- Code that used an update's count to let one caller through, `updateAndCount({ claimed: true }) === 1`, now has to put the old value in the filter.
- `roots` is in no hash, so no database has to be migrated or signed for the new names.
- These can be added later without breaking anybody: an entry in `db.orm` for each variant, letting an author name `roots`, and accepting a shared collection in `from(...)`. Giving `from(...)` a variant's fields on a polymorphic collection could not.

## Alternatives considered

- **Collection names in `db.orm`,** with a separate fix for models that share one. Application code would still depend on `@@map`.
- **`db.orm` built from the models, and `roots` ignored.** An older `contract.json` does not show whether its author named the `roots`, so applications that still use such a file would lose their names on the upgrade.
- **Letting an author keep naming `roots`.** The reasons are above. After general availability the option could not be removed.
- **Limiting a root that names a variant to that variant,** as ADR 353 does for SQL. It would keep a second name for a model, for old files only.
- **`db.query` as the builder.** One name would mean "build" on one database and "run" on the others.
- **A model's name as an argument of `from(...)`,** to choose among several in one collection. The other models' documents would get the wrong type.
- **Each database's own number, documented and left to the application.** The difference is silent.
- **The count of changed documents.** It is the more precise number, and `db.query(plan)` still gives it. As the only number, it silently differs from every other database.
