# MongoDB ORM: include, create and update do what they say (TML-4378, TML-4379, TML-4380)

One pull request with three fixes to the MongoDB ORM. The repository asks for few, larger pull requests. No framework change, no new public name.

## Problem

1. Two `profiles` hold the same `ownerId`. `db.orm.owners.include('profile').all()` (a `1:1` relation) returns that owner twice, and `.limit(2)` then leaves out the next owner.
2. An owner has no `email`. A relation joins `owners.email` to `pets.ownerEmail`. `include('pets')` returns every pet without an `ownerEmail`.
3. All variants share the base's collection. By reading, an include of a relation whose target is a variant (`Bug`) adds no discriminator condition, so it also returns a `Feature` with the same key. Confirm first that PSL or TypeScript can declare such a relation, and reproduce it.
4. The application passes its own `MongoClient` created with `forceServerObjectId: true`. `create()` and `createAll()` return `_id: null`, typed `string` (GitHub #30517).
5. `updateFirst((u) => [u.tags.push('a'), u.tags.push('b')])` stores only `b`, and `[u.n.inc(1), u.n.inc(2)]` adds 2, with no error.

1, 2 and 5 were reproduced through the ORM on MongoDB 8.2.6, and 4 with the plain driver.

## Behaviour after the change

**Include**

- An include never changes how many root documents a read returns, nor which ones `limit` and `offset` select.
- When several documents match a to-one relation, one is included; which one is not promised. This is our choice: on SQL the contract refuses a one-to-one over a non-unique key, and MongoDB contracts have no such rule. Whether they should is a question for the contract, raised separately.
- A null or missing key matches nothing: a to-one relation reads as `null`, a to-many as `[]`.
- If 3 is confirmed, an include of a relation to a variant returns only that variant's documents.

**Create**

- `create()` and `createAll()` return the stored `_id` whatever the client's `forceServerObjectId` says. Prisma opens its database with the option off, so the driver makes the `_id`, as it does by default. This applies to every insert Prisma sends, the query builder's and `db.raw`'s included, whose `insertedId` was wrong too. The user's own use of their client is untouched.
- Considered: refusing the option. That would lock out an application that shares one client with other code, to protect a setting whose only effect is who makes the id. Reading the document back costs a hidden round-trip, which the project intent rules out.

**Update**

- An update callback that returns more than one operation for the same stored field throws `ORM.ARGUMENT_INVALID` before any command is sent, reads included, in `updateFirst`, `updateAll`, `updateAndCount` and `upsert`. This covers the same operator twice and two different operators.
- `updateAll` reads the matching ids before it compiles the update today, so compile first.
- Payload: `problem: 'repeated-field-operation'`, `model`, `method`, `field` (as the caller wrote it), `operators` (in order). Check the name of `problem` against its neighbours in `error-reference.md`.
- The message says how to get the result: one operation with the combined value (`inc(3)`), or `set` with the whole list; a second update last, since two updates are two writes. Pushing several values at once is an everyday port from Prisma 6, which took `push: ['a', 'b']`, and both ways above are weaker: `set` can lose another client's change. So the message for a repeated `push` or `addToSet` names a way that does it in one atomic command and that you have run: the query builder with `$each` if it can, otherwise `db.raw`. Pushing several values from the ORM is on the list for after GA.
- Considered: combining. `push` twice could become `$each` and `inc` twice a sum, but `set` twice, `push` with `pull`, or `pop` twice have no such form, so users would have to know which pairs combine. It can be added later without breaking anyone; a refusal could not.
- Two different operators already fail on the server (error 40), except in the pipeline form of `upsert`, where the last silently wins. Checking both cases in one place gives one error and closes that gap.

## What settles it

- Include: ADR 175 (the shared ORM collection interface, to-one coercion) and 10. MongoDB Family, "Row type inference … and the `include` interface all work the same way across families". In SQL null equals nothing.
- Create: `scalar-types.md`, "`create()` and `createAll()` return each document as stored … without a second query".
- Update: `mongodb-user-promise.md`, "One update takes one operation per field, so a second change to `tags` is its own update." The query builder refuses the same operator twice with the same code (`foldUpdateOps`).

## Guidance for the build (open to challenge)

- `compileIncludes` in `packages/2-mongo-family/5-query-builders/orm/src/compile.ts`. Emit the include stages after `$limit` and before `$project`: then they cannot affect which roots are selected, and documents that are dropped are not joined. The unit test "orders stages" changes on purpose.
- `$lookup` takes `localField`/`foreignField` together with a `pipeline`. Put in it, only where needed: the variant condition; a condition that the foreign key is not null, unless either side is `_id`; `{ $limit: 1 }` for a to-one relation, unless the foreign field is `_id` and the local field is not a list (a list of ids matches several `_id`s). Keep `$unwind`. A to-one include from a single key to `_id` of a plain model then keeps its two stages exactly as today, which the server can optimise. I ran this shape: right results, index used.
- `{ field: { $ne: null } }` drops a document whose foreign key list holds a null beside real values. PSL can declare lists with nullable elements. For those, test the root's key instead: `let: { k: '$<local>' }` with `{ $expr: { $ne: [{ $ifNull: ['$$k', null] }, null] } }`. Not run: check results and index use. Criterion 3 requires the result; if the `let` form fails or loses the index, ask. One gap stays: a local list that itself holds a null still matches a null element of a foreign list. Say so in your report, not in the docs.
- The variant condition: take the discriminator field and its stored name from the base, through `targetModel.base` and the base's `variants`. The validator accepts only the target model's own fields as the target field, so reproduce with a back-reference over a key that the variant itself declares.
- Lists of ids as keys must keep working on either side.
- `client.db(dbName, { forceServerObjectId: false })` covers `insertOne` and `insertMany` by reading driver 7.5.0 (`insertMany` ignores the option on the call itself). Open the database in one function used by both `fromConnection` in `packages/3-targets/mongo/3-driver/src/mongo-driver.ts` and `src/core/runtime/mongo-runtime-driver.ts`.
- Put the repeated-operation check beside `#rejectDocumentIdOps` in `orm/src/collection.ts`, which knows the model and method. Compare stored paths, so `u.tags` and `u('tags')` are one field. A path and its parent are refused by the server; leave that.
- `upsert` is being rewritten by another session. Touch it only to call this check.

## Acceptance criteria

Integration tests run against a real server.

1. A `1:1` include with two matching documents returns each root once; `limit` and `offset` select the same roots as without the include. Integration.
2. Roots with a missing and with an explicit null key get `null` (to-one) and `[]` (to-many), although documents with missing and null foreign keys exist. Integration.
3. A root with a real key gets all its related documents, and a local key that is a list of ids gets each of them. A foreign list `[null, 'd']` still matches `'d'` and not a null key. A root whose list of ids is empty gets `[]`, also when documents with null and missing foreign keys exist. Integration.
4. If a relation to a variant can be declared, its include returns only that variant's documents, to-one and to-many. Assert which documents come back, not whole rows, because variant fields still decode wrongly (another project). Integration.
5. A to-one include from a single key to `_id` of a model that is not a variant compiles to the same `$lookup` and `$unwind` as today; one whose local key is a list has the limit. Unit.
6. With a passed-in client that sets `forceServerObjectId: true`, `create()`, `createAll()` and one query builder insert return the stored `_id`, and the user's own insert through that client still leaves the id to the server. Integration.
7. Same operator twice, two operators, and `u.tags` with `u('tags')` throw with the payload above in all four methods, with no command sent. Different fields, and two paths inside one embedded document, still work (`upsert` refuses every dot path already, so the second does not apply there). Unit.
8. Each new test fails when its fix is taken out.
9. Docs say what the code does: 10. MongoDB Family (include, mutation operators), the skill (`queries-mongo.md` on `.include` and field operations; `contract.md`, which states the refusal of a non-unique one-to-one without limiting it to SQL), `mongodb-user-promise.md`, `error-reference.md`, and the facade README on `mongoClient`.
10. Upgrade instructions cover the refused update, through the `record-upgrade-instructions` skill.

## Not in this slice

What `upsert` stores on insert; binary subtypes (TML-4381, the next slice); how a missing list reads (another project makes it `[]`, so assume nothing about `undefined`); filters inside an include; decoding variant fields; an include of a required relation whose document is missing; a uniqueness rule for one-to-one relations.
