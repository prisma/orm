# MongoDB migration files hold every BSON value, and every transform applies

Linear: [MongoDB GA: migration files hold every BSON value](https://linear.app/prisma-company/project/mongodb-ga-migration-files-hold-every-bson-value-and-every-transform-a9792b776c1b). Tickets: TML-4140, TML-2506, TML-3612, TML-4138.

## Problem

A person who changes data in a MongoDB migration writes it in `migration.ts`, runs that file, which writes `ops.json`, and applies it with `prisma db migrate`. Four things go wrong today. The first three leave a migration that can never be applied, or one that does something else than it says.

1. **Values JSON cannot hold are lost.** `ops.json` is written with `JSON.stringify`, so each BSON value becomes whatever that makes of it:

   | Written in `migration.ts` | Stored in `ops.json` | At `db migrate` |
   | --- | --- | --- |
   | `new ObjectId('64b0…')`, `new Date(…)` | a string | Refused for ever: the migration hash was taken from the value, not from the string |
   | `/^a/` | `{}` | Applied. The filter `{ name: {} }` matches nothing |
   | `new Long(5)` | `{ "low": 5, "high": 0, "unsigned": false }` | Applied. That object is stored in place of the number |
   | `{ _id: undefined }` | `{}` | Applied to every document in the collection |

   The first row was run on 2026-12-24 for the MongoDB GA inventory. The others were read from the code, and the first slice runs them.
2. **A transform written with the typed query builder cannot be applied.** `q.from('A').match(…).updateMany(…)` compiles and writes `ops.json`. `db migrate` answers "Unknown DML command kind: updateMany". The architecture docs show this builder in migrations. A typed read, as a check uses, works with seven of the pipeline stages and no others.
3. **A collection with a default collation and an index cannot be migrated.** MongoDB gives an index the collation of its collection and reports it. The operation's after-check says an index written without a collation has none, so `db init` creates the index and then stops with `MIGRATION.POSTCHECK_FAILED`, and does so on every run.
4. **A validator with an extra condition passes for ours.** The database holds our `$jsonSchema` and an `$expr` someone added. Writes the contract allows are refused, `db verify --strict` reports a match, and a migration that sets the validator is skipped as done. When the validator has no `$jsonSchema` at all, `db verify` does not show it, and `db update` replaces it without saying so.

These come before MongoDB is Generally Available because they change what `ops.json` holds, and from then on every 8.x release has to read what an earlier one wrote.

## Outcome

- Any BSON value written in a migration reaches the database with its type, and a reviewer can read it in `ops.json`.
- Every query the typed builder can make can be the `run` or the check of a data transform.
- A collection with a default collation can have indexes, also when its migration was written by 8.0.1.
- Verify, `db update` and the after-check see the whole validator.
- A migration file 8.0.1 wrote still reads, hashes and applies as it did, apart from the collation case, which now succeeds.

## Design

### 1. BSON values in `ops.json`

A value JSON holds exactly is written as JSON, as today. Any other BSON value is written as MongoDB Extended JSON v2:

```json
"filter": { "_id": { "$oid": "64b000000000000000000001" } },
"update": { "$set": { "at": { "$date": "2020-01-01T00:00:00Z" }, "n": { "$numberLong": "5" }, "tries": 3 } }
```

- **Numbers.** A JavaScript number stays a JSON number, because the MongoDB driver chooses the same BSON type for it before and after. `NaN`, the infinities and `-0`, which JSON loses, are written as `$numberDouble`. `Int32`, `Double`, `Long` and `Decimal128` instances and `bigint` are written with their type. So no migration file that exists today gets another content or hash.
- **Dates** use the readable form Extended JSON has for the years 1970 to 9999, and `{ "$date": { "$numberLong": "…" } }` outside them. ADR 192 wants a reviewer to see in `ops.json` what will happen, and milliseconds since 1970 don't show that.
- **Every other type** has its canonical form: `$oid`, `$binary` (a `Uint8Array` too), `$timestamp`, `$regularExpression` (a JavaScript `RegExp` too), `$code`, `$symbol`, `$minKey`, `$maxKey`.
- **An operation that holds such a value says so** with the field `"values": "extendedJson"`. An operation without it means what it means today: its documents go to MongoDB as they are. 8.0.1 refuses an operation with a field it does not know, before it runs anything, instead of storing `{ "$date": … }` as a subdocument, which MongoDB accepts in a `$set` (run on 8.3.18). The format version stays 1: see Decision records.
- **What cannot be stored is refused when `migration.ts` runs,** with `MIGRATION.INVALID_OPERATION_ENTRY`, the operation and the path of the value: `undefined`, a function, a class instance that is not a BSON value, and a circular reference.
- **A plain object that looks like Extended JSON,** such as `{ $date: 'x' }`, keeps its meaning in an operation without the field: it is sent as it is. In an operation that also holds a BSON value it could be read either way, so it is refused in the same way. No key Extended JSON reserves is a MongoDB operator (checked for all thirteen on 8.3.18: MongoDB refuses each as a query operator and as an expression).
- **The reader accepts only the form the writer writes,** and refuses anything else by its path. The `bson` library also reads looser forms, some silently wrong: `{ "$numberInt": "abc" }` reads as 0.

**Where it happens.** An operation holds its documents in this stored form from the moment a factory (`dataTransform`, `deleteDocuments`, `createIndex`, `collMod` and the others) returns it. The runner already reads every operation through one deserializer, whether it comes from a file or straight from the planner, and that deserializer turns the values back. This needs no change in the framework, which hashes and writes the operations it is given: they are already plain JSON, so the hash is right.

Comparing a check with what the database reports has to compare BSON values by value, for a partial index or a validator that holds one.

**Statement previews** (`migration show`, `migration plan`) print these values as mongosh takes them: `ObjectId("…")`, `ISODate("…")`.

### 2. Transforms from the typed builder

`dataTransform` turns a typed command into the MongoDB command it stands for, when `migration.ts` runs, and `ops.json` stores that as the raw commands it already has: `updateMany` becomes `rawUpdateMany` with a plain filter and update, and a typed pipeline becomes `rawAggregate`.

- This is what ADR 192 asks for: `ops.json` carries the form after lowering, and applying it compiles nothing.
- It covers every stage and expression the builder has or gets later, without a new shape in the format.
- The raw update commands gain an optional `upsert`, since the typed ones have it.
- The code that turns the syntax tree into documents needs no codec and moves from the adapter to the family's `mongo-lowering` package, where the target can use it. The adapter uses it from there.
- The reader keeps the typed `aggregate` command, because 8.0.1 wrote it. Nothing writes it any more. Running an existing `migration.ts` that has a typed check again therefore writes other content and another hash. Files that are not written again don't change.
- A value that still waits for its field's codec (`MongoParamRef`) is refused when the file runs. The builder makes none today. The project that makes it encode values by field has to resolve them here.

### 3. Default collations

An index without a collation means "the collection's". So:

- **The runner** compares an after-check or before-check on `listIndexes` with that meaning. An index whose collation is the collection's own also matches a check that says "no collation", and one that differs doesn't. An index MongoDB reports without a collation, on a collection that has one, uses the `simple` collation, and matches a check for `simple` only. The checks stored in `ops.json` stay as they are, so a migration 8.0.1 wrote now applies.
- **The verifier and the planner** give an index without a collation its collection's before they compare.

### 4. The whole validator

- Introspection keeps everything in a validator, not only its `$jsonSchema`. Verify reports a validator with an extra or different condition as different from the contract's, in both modes, as it does a `$jsonSchema` that differs. A validator on a collection whose contract has none is reported as an extra.
- `db update` plans the validator change, and says in its label that it removes a condition the contract does not have.
- The after-check of `collMod` compares the whole validator, as the one of `createCollection` does. This changes the hash of newly written migrations only.

## Alternatives rejected

- **Canonical Extended JSON for every value, numbers too.** Every number in every migration would become `{ "$numberInt": "1" }`: hard to review, and another hash for each existing `migration.ts`.
- **Relaxed Extended JSON as MongoDB defines it.** It writes a `Long` as a plain number, so the type is lost.
- **Our own tags, or codec ids beside each value.** Extended JSON is MongoDB's standard, its users know it, and `mongo/bson@1` stores it in `contract.json` already.
- **A reader for each typed command, stage and expression.** It would freeze some 45 classes of our syntax tree in a stored format, and every stage added later would be a format change.
- **Have the framework convert to JSON before it hashes.** It would turn the refusal into a transform that matches nothing.
- **Write the collection's collation into each `createIndex`.** A hand-written `createIndex` and the migrations 8.0.1 wrote would still fail.

## Non-goals

- BSON values in `contract.json` (a partial filter with a date, enum members of type long or ObjectId, TML-3470). Project 1.1 owns that format, and can use the same form.
- Encoding builder operands by field (project 1.3). Here a value is stored as the builder was given it.
- A collation setting removed from the contract (TML-3795).
- Transactions for data transforms (TML-2282).

## Acceptance criteria

1. For each BSON type, a transform with that value in its filter and in its update, written with `migration.ts` and applied with `db migrate`, matches and stores a value of that type on a real server. The same for the four rows of the table in Problem: the first three apply correctly, `undefined` is refused when the file runs.
2. A check and a partial index that hold a date or an ObjectId pass their before- and after-checks, and a second run skips them.
3. Refusals when writing and when reading name the operation and the path.
4. Each of the eight typed write commands, and a pipeline with a stage the old reader did not know, applies from `ops.json` with the effect it has when run through the client.
5. A collection with a default collation and an index passes `db init`, `db migrate`, `db verify --strict` and a second run. So does one with a `simple` index and one with an index that names another collation. An index whose collation differs from what the contract means is reported.
6. The migration 8.0.1 writes for criterion 5 applies unchanged.
7. `db verify`, with and without `--strict`, reports a validator that has an extra condition, and one with no `$jsonSchema`; `db update` restores the contract's and says what it removes; a `collMod` is not skipped over such a validator.
8. The stored samples of 8.0.1 and the fixed migrations in `migration-format-1.test.ts` pass unchanged.
9. The published 8.0.1 packages (`8.0.1-ea.0` for MongoDB), given a file with the new field, refuse it and leave the database unchanged.
10. An operation without the field keeps its hash and its meaning, also when one of its documents has a `$date` or `$oid` key.
11. No file in `packages/1-framework` changes.

## Adapter impact

MongoDB only: `2-adapter` (introspection, lowering moves out, the inspection the runner reads) and `1-target` (factories, serializer, runner). No SQL target changes.

## Decision records and docs

Amend ADR 188 (serialization, checks, DML operations), ADR 192 (what MongoDB's `ops.json` carries) and ADR 331. ADR 331 gets a rule about maturity: what only a family or target below GA writes inside a format becomes final when that family or target is GA, and what the framework or a GA family writes is final since 8.0.0. Until then such a change keeps the format version, but an earlier release must still refuse the file rather than misread it. This follows from the compatibility policy, which covers only what is GA, and from the reason ADR 331 gives for raising a version, that "an earlier reader would not notice the entry". Raising the version instead would need a new hook between the framework's migration writer and the family, for people whose packages are pinned to one minor release. Update "10. MongoDB Family", "7. Migration System", the Prisma 8 skill's migration pages and the upgrade instructions, which name the message 8.0.1 gives for the new file ("report a bug") and say to upgrade. Extend the stored samples' `mongo` project.

## Failure state

The writer refuses before `ops.json` is written. The reader refuses before the first operation runs, since it reads all of them first.

## Assumptions

- The riskiest: every factory can hand out its operation in stored form without breaking code that reads operations before the runner does (the planner's rewrite checks, the previews, `db update`'s advice). Slice 1 tests it first.
- MongoDB keeps the validator's keys in the order given, so comparing it whole holds once a `collMod` ran. `createCollection` relies on this already.
