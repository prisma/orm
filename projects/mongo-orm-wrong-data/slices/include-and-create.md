# Slice 1: `include` and `create` return the right documents (TML-4378, TML-4379)

Bug fixes. No public name, type or option changes. Two pull requests carry this project, because the repository asks for few, larger pull requests: this one holds fixes that change only wrong results, the other holds new refusals.

## Problem

1. Two `profiles` documents hold the same `ownerId`. `db.orm.owners.include('profile').all()` (a `1:1` relation) returns that owner twice, and `.limit(2)` then leaves out the next owner.
2. An owner has no `email`. A relation joins `owners.email` to `pets.ownerEmail`. `include('pets')` returns every pet without an `ownerEmail`.
3. The application passes its own `MongoClient` created with `forceServerObjectId: true`. `create()` and `createAll()` return `_id: null`, typed `string`.

All three were reproduced on MongoDB 8.2.6 (1 and 2 through the ORM by the inventory, all three with the plain driver by me).

## Behaviour after the change

1. An include never changes how many root documents a read returns, nor which ones `limit` and `offset` select. When several documents match a to-one relation, one of them is included; which one is not promised.
2. A key that is null or missing matches nothing: a to-one relation reads as `null`, a to-many relation as `[]`.
3. `create()` and `createAll()` return the stored `_id` whatever the client's `forceServerObjectId` says.

## What settles it

- "The ORM presents the same chaining API to consumers regardless of database family" and "Row type inference … and the `include` interface all work the same way across families" (10. MongoDB Family, "ORM"). The SQL ORM reads a to-one include as `children[0] ?? null` (`packages/3-extensions/sql-orm-client/src/collection-dispatch.ts`), and in SQL null equals nothing.
- `scalar-types.md`: "`create()` and `createAll()` return each document as stored … The ORM computes it from the document it sent, without a second query". That promise needs an `_id` made on the client. "No hidden extra round-trips" (project intent) rules out reading the document back.

## Suggested mechanism (guidance, open to challenge)

- `compileIncludes` in `packages/2-mongo-family/5-query-builders/orm/src/compile.ts`. `$lookup` accepts `localField`/`foreignField` together with a `pipeline`. Add `{ $match: <foreign key is not null> }` when neither side is `_id` (an `_id` is never null, so joins on `_id` need nothing), and `{ $limit: 1 }` for a to-one relation whose foreign field is not `_id`. Keep `$unwind` with `preserveNullAndEmptyArrays`. Joins on `_id` as the foreign field, the usual to-one, then compile exactly as today, so the server can still optimise them. I ran this shape: right results, and an index on the foreign field is still used (`collectionScans: 0`).
- `{ field: { $ne: null } }` also drops a document whose foreign key is a list that contains a null among real values, which matches correctly today. Find out whether a contract can relate to a list field with nullable elements. If it can, use a condition that keeps those documents; if it can't, `$ne: null` is fine. Keys that are lists of ids must keep working (another project will read Prisma 6 many-to-many relations as a list field and a to-many relation).
- For 3: the driver's `insertOne` accepts `forceServerObjectId: false`, but `insertMany` ignores it (`shouldForceServerObjectId` in the driver's `bulk/common.js` looks only for `true`). Both read `db.options`, so opening the database with `client.db(dbName, { forceServerObjectId: false })` may cover both. There are two places: `fromConnection` in `packages/3-targets/mongo/3-driver/src/mongo-driver.ts` and `src/core/runtime/mongo-runtime-driver.ts`. Not verified for `insertMany`. The user's own `MongoClient` must stay as it is for their own calls.

## Acceptance criteria

1. A `1:1` include with two matching documents returns each root once, and `limit`/`offset` select the same roots as without the include. Integration test on a real server.
2. A root with a missing key, and one with an explicit null key, get `null` for a to-one and `[]` for a to-many include, although documents with a missing and with a null foreign key exist. Integration test.
3. A root with a real key still gets all its related documents, and a local key that is a list of ids gets each of them. Integration test.
4. A to-one include whose foreign field is `_id` compiles to the same two stages as today. Unit test.
5. With a passed-in client that sets `forceServerObjectId: true`, `create()` and `createAll()` return the `_id` the server stores, and the option still holds for the user's own use of that client. Integration test.
6. The include section of "10. MongoDB Family", the skill's section on `.include` and the facade's README say what a reader needs to know, in a sentence each, where they cover the topic.

## Not in this slice

`upsert`, how a list missing from a document reads (another project makes it `[]`; assume nothing about `undefined`), filters inside an include, undecoded variant fields, and an `include` of a required relation whose document is missing.
