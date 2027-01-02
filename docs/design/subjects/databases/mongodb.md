---
type: Subject Page
title: "MongoDB"
description: "What users of MongoDB are promised as a whole, what they give up, and how Prisma 8 compares with the `mongodb` driver, Mongoose and Prisma ORM 6. For example: Prisma 8 is meant to support transactions on MongoDB, and it does not enforce referential integrity there. Not here: how MongoDB differs in one respect, such as its indexes in migrations or what its queries can express. This belongs to the subject of that respect. Which versions of MongoDB are supported is in Supported platforms."
---

# MongoDB in Prisma 8 — The User Promise

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Databases](../databases.md). <!-- recall -->

What does Prisma 8 offer a MongoDB user, and why would they choose it over the `mongodb` driver or Mongoose? This document states the value proposition from the user's perspective: what they get, what they give up, and where Prisma 8 sits between "raw driver" and "full ORM". Every example uses the API as it ships; `examples/mongo-demo` is the worked application.

See also: [MongoDB primitives reference](../../../reference/mongodb-primitives-reference.md), [MongoDB Family subsystem](../../../architecture%20docs/subsystems/10.%20MongoDB%20Family.md).

**External input**: The MongoDB Node.js Driver team provided a [feature gap analysis](../../../reference/mongodb-feature-support-priorities.md) of Prisma ORM 6 and a [user journey narrative](../../../reference/mongodb-user-journey.md) that informed this document.

---

## The design

This section explains how MongoDB fits into Prisma ORM. The whole design stands in [MongoDB Family](../../../architecture%20docs/subsystems/10.%20MongoDB%20Family.md).

MongoDB's data model is fundamentally different from SQL: documents instead of rows, embedded documents instead of joins, no enforced schema, no foreign keys. That is why supporting it matters beyond MongoDB itself. If the architecture can accommodate it without breaking its core abstractions, it generalizes to other databases, too.

- **MongoDB is its own family, and not a target of a "document" family.** SQL databases share a query language and the relational model. There is no equivalent shared interface among document databases, so another one would be a family of its own. The family and the target are separate all the same, so that a database compatible with MongoDB can become a second target without changes to the family.
- **The contract has the same shape as for SQL.** The principles for it apply to every database and stand in [Data contract](../data-contract.md#principles-for-the-contracts-of-all-databases). Only the storage part differs.
- **What embeds is decided by ownership.** A model that lives inside another's documents names its owner. It is still a model with an identity, and it is reached only through its owner. The models below one entry point form a tree, and none contains itself. Data without identity, like an address, is a value object, and so is data that nests to any depth: a value object may contain itself. A variant of a model is stored with its base, so it has no owner. Models with variants aren't embedded, and a variant embeds no model of its own, because the ORM client reads and writes only what belongs to the base there. An entry point must name its collection, and so must a model that is referred to from another collection. Otherwise the collection would get no validator and no indexes, and nobody would notice a change to its fields ([ADR 177](../../../architecture%20docs/adrs/ADR%20177%20-%20Ownership%20replaces%20relation%20strategy.md), [ADR 178](../../../architecture%20docs/adrs/ADR%20178%20-%20Value%20objects%20in%20the%20contract.md)).
- **The contract describes what is intended, and the database can be made to enforce it.** MongoDB enforces no types by default. Migrations give each managed collection a validator that is derived from the contract. Validators are *closed*: a document with a field that no model declares is refused, and a document of a model with variants has to match exactly one of them. What a field may contain follows from its codec, so the types of an extension work without any change to the derivation. Where a value object contains itself, the validator describes the first level and accepts any object below it, so that no valid document is refused. **A read doesn't rely on the validator:** it returns a value of the field's type, or it fails and names the collection, the field, and the document if the read fetched its `_id` ([ADR 356](../../../architecture%20docs/adrs/ADR%20356%20-%20A%20MongoDB%20read%20returns%20a%20value%20of%20the%20field's%20type,%20or%20fails.md)); [some reads don't do this yet](../../../architecture%20docs/adrs/ADR%20356%20-%20A%20MongoDB%20read%20returns%20a%20value%20of%20the%20field's%20type,%20or%20fails.md#not-reached-yet). Collections that Prisma doesn't own get no validator, because the shape of their documents isn't Prisma's to decide, and neither do those of a Prisma 6 schema, because a Prisma 6 database has none. If several models share a collection, nothing tells their documents apart, so renaming or removing a field that another of them also stores is refused, unless all of them rename it in the same way.
- **Prisma adds no guarantee that MongoDB doesn't have.** There is no emulated referential integrity: deleting a document leaves alone the documents that refer to it.
- **Every read is an aggregation pipeline,** also a simple one. MongoDB's `find()` can do nothing that a pipeline can't, and a second way would double the work for each feature of queries ([ADR 183](../../../architecture%20docs/adrs/ADR%20183%20-%20Aggregation%20pipeline%20only%2C%20never%20find%20API.md)).
- **Mutations keep MongoDB's operators,** such as `$inc` and `$push`, because they are atomic changes that an assignment can't express. One update takes one operation for each field. Two aren't combined, because only some pairs have a combined form: two additions make a sum, but adding to a list and removing from it make nothing.
- **Names say how far a write reaches.** The query builder has `updateAll` and `deleteAll` for writes without a condition, so that they are easy to find in the code. There is no `upsertMany`, because MongoDB inserts at most one document then, and the name would mislead.
- **The ORM client and the query builder divide the work.** The ORM client thinks in models and can span collections. The query builder works on one collection with one command, for reads as well as for writes, and migrations use it, too, instead of building commands by hand. In the query builder, a method exists only where MongoDB can carry it out after the calls before it, so an illegal chain doesn't compile ([ADR 201](../../../architecture%20docs/adrs/ADR%20201%20-%20State-machine%20pattern%20for%20typed%20DSL%20builders.md)). It addresses a field in the same way in a filter and in an update ([ADR 180](../../../architecture%20docs/adrs/ADR%20180%20-%20Dot-path%20field%20accessor.md)).
- **MongoDB stores no defaults.** So a default of the database is refused, and values are generated by the client. Such a value applies to every document of a collection, so in a model with variants it belongs to the base.
- **Migrations work as on SQL.** MongoDB does have state on the server: indexes, validators and the options of collections. Its changes of the schema can't run in a transaction, so each contract space is signed by itself once it has been verified, and a failed run can be repeated. An operation without a check runs again then, even if it was done already. This matters most for a move of documents into a time-series collection: such a collection doesn't enforce a unique `_id`, so a repeated run adds the documents that are still in the source a second time, if the first run stopped after the copy and before the delete or the drop of the source had finished. First make sure that the copy has finished: MongoDB can keep running it after the connection breaks. Then finish the delete or the drop by hand before you repeat the run, but only if nothing has written to or deleted from either collection since the run began, and keep writes to both stopped until the source is deleted: a document that was written to the source after the copy would be lost. Otherwise, first compare the two collections, and settle which documents each should keep ([ADR 188](../../../architecture%20docs/adrs/ADR%20188%20-%20MongoDB%20migration%20operation%20model.md)).
- **The aim is a symmetrical interface, not an identical one.** A developer chains the same calls as on PostgreSQL, except where the database itself prevents it, or where another way is more idiomatic on MongoDB.

---

## Who is the user?

A TypeScript developer building an application backed by MongoDB. They want to move fast, catch errors at compile time, and not think about low-level database plumbing. They may be:

- **New to MongoDB** — coming from SQL/Prisma ORM, want familiar patterns
- **Experienced with MongoDB** — frustrated by Mongoose's type gaps, want better DX without losing Mongo idioms
- **Using both SQL and Mongo** — want one contract model and one toolchain across both

---

## The three promises

### 1. Your domain model is the source of truth

**The problem without Prisma 8**: MongoDB is schemaless. The "schema" lives in scattered Mongoose model definitions, ad-hoc TypeScript interfaces, or nowhere at all. When the schema drifts, nobody notices until production data is wrong.

**What Prisma 8 gives you**: You describe your domain once, in a data contract. The contract is a machine-readable, validated, versioned artifact: your TypeScript types, ORM operations, migrations and the collections' validators all derive from it.

#### What this looks like

Adapted from `examples/mongo-demo/src/contract.prisma`:

```prisma
enum UserRole {
  @@type("mongo/string@1")
  Admin  = "admin"
  Author = "author"
  Reader = "reader"
}

type Address {
  street  String
  city    String
  zip     String?
  country String
}

model User {
  id      ObjectId @id @map("_id")
  name    String
  email   String
  role    UserRole
  address Address?   // embedded: stored inside the user document
  posts   Post[]     // referenced: stored in the posts collection
  @@map("users")
}

model Post {
  id        ObjectId @id @map("_id")
  title     String
  kind      String
  views     Int
  tags      String[]
  createdAt DateTime
  authorId  ObjectId
  author    User @relation(fields: [authorId], references: [id])
  @@discriminator(kind)
  @@map("posts")
}

model Article {
  summary String
  @@base(Post, "article")
}
```

The contract captures:

- **Models and fields**, with types mapped to BSON through codecs and TypeScript types derived from them.
- **Embedded documents** as value objects (`type Address`), stored inside the parent document.
- **References** between collections (`@relation`), which the ORM can load with `include`.
- **Polymorphism**: `@@discriminator` on a base model and `@@base` on each variant, stored in one collection.

#### What the contract guarantees

- **Type derivation**: every model has TypeScript types, and ORM inputs and results are derived from them.
- **Server-side validation**: migrations give each managed collection a `$jsonSchema` validator built from the contract, so writes that bypass Prisma 8 are checked too. A collection whose control policy is `tolerated`, `external` or `observed` gets no validator, and neither does any collection of a contract read from a Prisma 6 schema. For such a collection, `db verify` can't tell whether the documents fit: the contract signature says which contract the database was signed with, and no command reads the documents to check it.
- **Cross-family consistency**: a SQL contract and a MongoDB contract share one model, so a tool can traverse the models and relations of either.

#### Existing databases

A Prisma 6 MongoDB schema can be the contract source as it is (`prisma6Schema`), which lets an existing Prisma 6 application adopt Prisma 8 without rewriting its schema first.

---

### 2. Querying is type-safe and stays Mongo-native

**The problem without Prisma 8**: The `mongodb` driver's TypeScript support is shallow: dot-notation for nested fields is untyped, aggregation pipelines are `Document[]`, and update operators are not checked against your schema. Mongoose relaxes `FilterQuery` to `any` for generic functions to compile.

**What Prisma 8 gives you**: two query surfaces on one `db` value. The ORM (`db.orm.<collection>`) covers CRUD and references. The query builder (`db.query.from('<collection>')`) covers aggregation, and also writes on one collection.

#### Reading data

```typescript
// ORM roots are the keys of the contract's `roots` map. An authored contract names each after its collection (`@@map`).
const users = await db.orm.users.limit(10).all();

// Equality filters are a plain object; values are encoded through the field's codec.
const alice = await db.orm.users.where({ email: 'alice@example.com' }).first();

// Sorting uses Mongo's directions.
const recent = await db.orm.posts.orderBy({ createdAt: -1 }).limit(10).all();

// A reference is loaded with include, which lowers to $lookup.
const posts = await db.orm.posts.include('author').all();

// A variant narrows the collection and adds the discriminator filter.
const articles = await db.orm.posts.variant('article').all();

// Embedded data is part of the document; no include is needed.
const user = await db.orm.users.where({ id: userId }).first();
console.log(user?.address?.city);
```

The key behaviors:

- **Embedded documents need no `include`**, because they are part of the parent document. A `select` still limits the fields returned, so `select('name')` leaves out `address`.
- **References are loaded only when included.** `include` takes the relation name and loads one level; there is no refinement callback, so the included documents cannot be filtered, ordered or limited. An include never changes which documents the read itself returns, and a document whose key is null or missing gets `null` or `[]`.
- **The ORM's `where` takes an object of equalities or a filter expression.** For comparisons, `$in` and boolean composition, pass a filter built with `MongoFieldFilter` (`eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `in`, `nin`, `isNull`, `isNotNull`) and combine filters with `.and(...)`, `.not()` and `MongoOrExpr.of([...])`. These name fields as strings, so the field names are not checked at compile time. There is no callback form of `where` and no `ilike`, `contains` or list operators such as `has`.

#### Aggregation

```typescript
import { acc } from '@prisma/orm-mongo/query-builder';

const plan = db.query
  .from('posts')
  .match((f) => f.authorId.eq(authorId))
  .group((f) => ({ _id: f.kind, postCount: acc.count() }))
  .sort({ postCount: -1 })
  .build();
const byKind = await (await db.runtime()).query(plan);
```

The pipeline builder is typed against the contract: stage by stage, it knows the shape of the documents flowing through it. It also has `lookup`, `geoNear`, `search` and `vectorSearch` stages.

#### Writing data

```typescript
const user = await db.orm.users.create({
  name: 'Alice',
  email: 'alice@example.com',
  role: 'reader',
  address: { street: '123 Main St', city: 'Springfield', country: 'US' },
});

// Plain-object update: replaces the named top-level fields with $set.
await db.orm.users.where({ id: user.id }).updateFirst({ name: 'Bob' });

// Field operations: atomic, server-side, checked against the field's type.
await db.orm.posts
  .where({ id: postId })
  .updateFirst((p) => [p.views.inc(1), p.tags.push('mongodb')]);

// One update takes one operation per field: two on `tags` are refused, so a second change to it is its own update.
await db.orm.posts.where({ id: postId }).updateFirst((p) => [p.tags.addToSet('unique-tag')]);

await db.orm.users.where({ id: user.id }).deleteFirst();
```

Writes other than `create` and `createAll` require a `where`. Updating an embedded document is part of the parent's update, so it is atomic without a transaction.

#### The escape hatch

`db.raw` sends MongoDB commands as written, for anything the ORM and the pipeline builder do not express.

---

### 3. Prisma 8 manages schema evolution

**The problem without Prisma 8**: MongoDB enforces no schema by default, so schema changes are ad-hoc scripts, and nobody can say which documents have been migrated.

**What Prisma 8 gives you**: the same migration workflow as on SQL. `migration plan` compares two contracts and writes a migration that creates collections and indexes, updates validators, renames fields, and rewrites documents. Changes the planner cannot write itself are data transforms: a `check` that finds the documents still needing the change and a `run` that changes them. The runner skips a transform whose work is done and fails the migration if `check` still finds documents afterwards, so a migration is safe to run on any database at its starting point. See `skills/prisma-8/references/migrations.md`.

#### Runtime middleware

`mongo({ middleware: [...] })` takes a middleware chain that sees every execution, for logging, telemetry and caching.

---

## Planned, not available yet: transactions

Prisma 8 is meant to support transactions on MongoDB, so that changes to several documents are either all stored or not stored at all. It does not have them yet: the Mongo client has no `db.transaction(...)`. They will need a replica set or a sharded cluster, because MongoDB itself does not run transactions on a standalone server. The changes of data within one migration can use them later, too, without a change of the design, because the signature of each contract space stays the point at which its migration counts.

Prisma ORM 6 had transactions on MongoDB. Until Prisma 8 has them, an application that uses them has no equivalent to move to.

---

## What Prisma 8 does NOT promise (for Mongo)

- **Portability between SQL and Mongo.** The contract model is shared, but a SQL contract and a Mongo contract are not interchangeable, and the ORM surfaces differ: the SQL ORM's `where` takes a callback with typed operators, Mongo's takes an object or a filter expression.
- **Referential integrity.** Prisma 8 does not enforce referential actions on MongoDB: deleting a document does not cascade to, restrict on, or null out the documents that reference it.
- **Change streams.** There is no change-stream surface. MongoDB has them as a primitive, unlike SQL databases, so the lifecycle of the runtime would have to accommodate streams without an end beside ordinary queries.
- **Hiding that it's MongoDB.** Embedded documents, `ObjectId`, array operations and aggregation pipelines are all concepts the user will meet. Prisma 8 makes them type-safe, not invisible.
- **Field-level encryption.** MongoDB's CSFLE and Queryable Encryption are driver-level concerns that Prisma 8 does not manage.

---

## Where Prisma 8 sits in the ecosystem

| Concern | Raw `mongodb` driver | Mongoose | Prisma ORM 6 (Mongo) | **Prisma 8** |
|---|---|---|---|---|
| Schema definition | ❌ None | 🟡 JS schemas, partial TS | 🟡 PSL (composite types) | ✅ Contract (PSL or TS, value objects for embedded documents) |
| Type safety (queries) | 🟡 Top-level only | ❌ FilterQuery → any | 🟡 Generated | 🟡 Typed roots, fields and equality filters; operator filters name fields as strings; typed pipeline builder |
| Type safety (mutations) | ❌ None | 🟡 Partial | 🟡 Generated types | ✅ Typed inputs and field operations (`inc`, `push`, `pull`, `addToSet`) |
| Referential integrity | ❌ None | 🟡 Manual (middleware) | 🟡 Emulated referential actions | ❌ None |
| Embedded documents | ✅ Native | ✅ Native | 🟡 Composite types | ✅ Value objects |
| Polymorphism / unions | 🟡 Native (untyped) | 🟡 Discriminator plugin | ❌ Json fallback | ✅ Discriminator and variants |
| Schema validation | 🟡 Manual $jsonSchema | 🟡 Plugin-based | ❌ None | ✅ `$jsonSchema` validators kept in step with the contract by migrations |
| Aggregation pipelines | 🟡 Untyped arrays | 🟡 Untyped arrays | 🟡 `aggregateRaw` | ✅ Typed pipeline builder (`db.query`) |
| Vector / Atlas Search | 🟡 Raw pipeline stages | 🟡 Raw pipeline stages | 🟡 Raw queries | 🟡 `vectorSearch` and `search` stages on the pipeline builder |
| Change streams | ✅ Native | ✅ Native | ❌ Not supported | ❌ Not supported |
| Schema evolution | ❌ Manual scripts | 🟡 Manual (middleware) | ❌ No Mongo migrations | ✅ Planned migrations with data transforms |
| Transactions | ✅ Sessions | ✅ Sessions | ✅ `$transaction` (replica set) | ❌ Not yet, planned |
| Cross-family support | ➖ N/A | ➖ N/A | 🟡 SQL + Mongo (separate) | ✅ One contract model and toolchain for SQL and Mongo |
| Plugin/middleware | ❌ None | 🟡 Mongoose plugins | 🟡 Limited | ✅ Middleware chain on `mongo()` |

Legend: ✅ strong / native — 🟡 partial / manual — ❌ missing / none — ➖ not applicable

<!-- recall:begin -->

## More on this subject

**ADR**

- [ADR 367: The validator of a MongoDB collection accepts what the contract's types hold](../../../architecture%20docs/adrs/ADR%20367%20-%20The%20validator%20of%20a%20MongoDB%20collection%20accepts%20what%20the%20contract%27s%20types%20hold.md): Prisma derives a strict, closed `$jsonSchema` validator for every managed MongoDB collection, except from a Prisma 6 schema. An `Int`, `BigInt` or `Float` field accepts an `int`, a `long` or a `double` if its type holds the value exactly, and a data type declares such values. A `Time` or `Duration` field accepts only text in the form that its data type declares. The first branch of a field's `anyOf` names the BSON type that Prisma writes. List fields are required, and each root model has a branch in name order. All of it is in the storage hash.

**Design Doc**

- [MongoDB Family](../../../architecture%20docs/subsystems/10.%20MongoDB%20Family.md): Decides how MongoDB fits into Prisma ORM: a family of its own, one storage location per model, what the contract builder refuses, which collections get validators, how generated values and ids are filled, and that each contract space is migrated by itself. Explains the packages, the query builder's states, the runtime and how migrations are written.

**Pages of other subjects that concern this one**

- [ADR 356: A MongoDB read returns a value of the field's type, or fails](../../../architecture%20docs/adrs/ADR%20356%20-%20A%20MongoDB%20read%20returns%20a%20value%20of%20the%20field%27s%20type%2C%20or%20fails.md) (Types and values): MongoDB doesn't enforce the contract, so a read checks each value, list, embedded document and enum. A value that the field's type doesn't hold fails with `RUNTIME.DECODE_FAILED`, which names the field, and the document if the read fetched its `_id`. A number is read from another number type if the value is the same, and a list that Prisma 6 left out reads as `[]`. Some reads don't do this yet, such as one of a variant's fields through its base, and are meant to.
- [ADR 359: The MongoDB ORM does not retry an upsert after a duplicate key](../../../architecture%20docs/adrs/ADR%20359%20-%20The%20MongoDB%20ORM%20does%20not%20retry%20an%20upsert%20after%20a%20duplicate%20key.md) (Queries): If several calls insert the same new document at once, MongoDB can refuse one with a duplicate-key error (code 11000). The MongoDB ORM does not send the `upsert` again: the error reaches the caller, and the application decides. With a `where` that is nothing but the unique key, MongoDB settles most such races itself.
- [ADR 360: A MongoDB contract lists the documents each collection holds](../../../architecture%20docs/adrs/ADR%20360%20-%20A%20MongoDB%20contract%20lists%20the%20documents%20each%20collection%20holds.md) (Data contract): Every collection in the storage part of a MongoDB contract lists the fields that its documents hold, by stored name, under `documentShapes`. So a renamed or retyped field changes the storage hash, also in a collection without a validator. In a collection of several models, only a rename or replacement of a model in the same step can hide it. Each scalar records its codec and the data type that the database stores. The list also holds `@ignore` fields of a Prisma 6 schema.

**Pages that aren't binding**

- [MongoDB Feature Support Priorities](../../../reference/mongodb-feature-support-priorities.md): Which MongoDB features matter most to users, by the judgement of MongoDB's Node.js driver team, and which of them Prisma ORM 6 supported. It was input for the design of Prisma 8 and doesn't say what Prisma 8 supports.
- [MongoDB Idioms](../../../reference/mongodb-idioms.md): Which patterns experienced MongoDB developers use for modelling data, queries, updates and operation, each with an example, such as embedding what is read together, and what each would mean for Prisma 8. Written before most of the MongoDB support was built, so it doesn't say what Prisma 8 supports.
- [MongoDB Primitives Reference](../../../reference/mongodb-primitives-reference.md): How MongoDB itself works, for readers who know SQL: documents, BSON types, embedding and references, indexes, reads and writes, aggregation, transactions, change streams and views, with a table of SQL terms and their equivalents. It ends with what this meant for the first design of Prisma 8 on MongoDB.
- [MongoDB User Journey](../../../reference/mongodb-user-journey.md): Where a typical developer got stuck when using an ORM with an existing MongoDB database: introspection, polymorphic fields, moving data between collections, and vector search. It is a story based on input from MongoDB's Node.js driver team, with a table of what Prisma 8 meant to do about each point.

<!-- recall:end -->
