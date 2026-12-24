# MongoDB gets a `Uuid` type, and `Binary` stops dropping subtypes (TML-4384, TML-4381)

One pull request, so that the refusal never ships without the type that replaces it.

## Problem

MongoDB stores a binary value with a subtype, and subtype 4 means UUID. Drivers store UUIDs that way when they are set to the standard form; some, such as PyMongo, make the application choose. Older ones, or some by default, wrote subtype 3, whose byte order depended on the driver. UUIDs are a common `_id`. In Prisma 8 such a field can only be `Bytes` (the explicit type `Binary`):

- it reads as 16 raw bytes; writing them back stores subtype 0, so the value no longer equals the other UUIDs;
- `where({ deviceId: bytes })` sends subtype 0 and finds nothing;
- `Bson`, which our docs name as the way out, is refused on `_id`.

None of this gives an error. GitHub #30459.

## Behaviour after the change

**`Uuid`**, `field.scalar(type.Uuid())` in TypeScript, codec id `mongo/uuid@1`, with its own data type `mongo/uuid`, stored as BSON `binData`.

- It reads as a `string` in the canonical form: lower case, hyphenated 8-4-4-4-12. Traits `equality` and `order` (lower-case hex text sorts as the bytes do); check that nothing `order` turns on is wrong for it.
- A write and a filter accept that form in either case, and 32 hexadecimal digits without hyphens, which are the texts the driver's own `UUID` accepts. At run time they also accept the driver's `UUID` (and a `Binary` of subtype 4 with 16 bytes), as an `ObjectId` field accepts an `ObjectId`. Anything else is `RUNTIME.ENCODE_FAILED` naming the field. Any version of UUID is accepted; the text is not checked for version or variant bits. PostgreSQL's `Uuid` accepts more spellings, because PostgreSQL does; each type takes what its own database or driver reads. One pattern serves the codec and the data type.
- A read refuses anything but subtype 4 with 16 bytes, with `RUNTIME.DECODE_FAILED`. Subtype 3, the old UUID form, is refused with its own words: drivers wrote its bytes in different orders, so the value cannot be known. These errors have the payload that `Binary`'s have, below. The one for subtype 0 says that the value was written as plain binary and has to be rewritten as a UUID.
- It works as `_id`, in a list, in an embedded document, in `where` (object form, `MongoFieldFilter`, `$in`), in `include` as either key, in `upsert`, in update operations on lists, and as the codec of a prepared statement's parameter.
- In a contract, its value is the canonical text, and text casts to it, as `mongo/objectid` does. Nothing casts from `mongo/binary`. It has no `temporaryValue`, as `mongo/binary` has none, and the planner offers no conversion from text: the server can only make a UUID from text with `$toUUID`, which came with MongoDB 8.0, and our oldest server is 7.0. The docs give a driver script for a field, such as a Prisma 6 `String @default(uuid())`, that should become `Uuid`.
- An enum over `Uuid` is refused where one over `ObjectId` is, for the same reason: a validator cannot list the value.
- The collection validator says `binData`. MongoDB's `$jsonSchema` cannot check a subtype, so a managed collection accepts any binary value from another writer; the codec refuses it on read. The docs say so.

**`Binary`** (and so `Bytes`) refuses to read any subtype but 0 with `RUNTIME.DECODE_FAILED`. The message names the subtype and what to use: `Uuid` for subtype 4 with 16 bytes, `Bson` for any other. `Bson` is refused on `_id`, and the codec does not know the field, so the message must not promise `Bson` for an `_id`. The envelope has `received: 'binData'` and `subtype`. The runtime already adds the field, the collection and the document id. Writes are unchanged.

- Subtype 2, the old generic binary, is refused too. Written back as 0 it no longer equals the original, and a filter does not match it. Go's and C#'s drivers accept 2 when reading plain bytes; we are stricter on purpose, by the rule below.
- A field of a Prisma 6 schema can be declared neither `Uuid` nor `Bson`, so the message itself says to leave the field out with `select` until the project moves to a Prisma 8 schema, and the upgrade guidance has the steps below. Criterion 10's run proves that `select` avoids the refusal; if it does not, ask.

**What each affected user does.** These steps go into the upgrade instructions, and each is run first.

1. *Every value is subtype 4.* Declare `Uuid`. Nothing is rewritten. The application's type changes from `Uint8Array` to `string`.
**Changed on 2026-12-24, after review round 5 of #31632: there is no path without stopping.** The staged path described in case 2 gave wrong or missing results for relations with one side changed, unique fields, subtype 3, other programs and late write-backs. Every rewrite now follows one procedure with all programs stopped; who can't stop declares the field `Bson` and leaves it so. The text of case 2 below is kept for its reasons.

2. *A field holds subtypes 0 and 4*, the likeliest case, because Prisma wrote 0. Neither type reads both, but `Bson` does. For a field that is not `_id`, in stages without stopping: declare `Bson` with the upgrade and write the driver's `UUID`; rewrite the old values; declare `Uuid`. Run it to check that `where` on a `Bson` field can ask for both forms, and what the two type changes do to the validator; correct the steps if either fails. For an `_id`, and for a Prisma 6 application that still writes subtype 0, stop the writes and rewrite before the new release is deployed. An `_id` cannot be changed in place: it takes a new document, and an update of every reference to it. Warn that bytes which came from a subtype 3 value become a wrong UUID, without an error, unless their order is corrected. The rewrite is a script with the driver: MongoDB documents that `$convert` from subtype 0 to 4 returns the value unchanged on 8.0 and fails from 8.1, and `$subtype` needs 8.3.
3. *Subtype 3, or any subtype but 0 and 4.* Declare `Bson`. For an `_id` there is no type: read it with `db.raw`, convert it in the byte order of the driver that wrote it, and store it as subtype 4 as in step 2. A type that names the byte order can be added later.
4. *A Prisma 6 schema.* Its reader accepts `Bytes` fields and, soon, `Bytes` ids, and the schema cannot say `Uuid`.
   - An ordinary field: keep the application running with a `select` that leaves the field out, also on every write that returns documents (`updateFirst`, `updateAll`, `deleteFirst`, `upsert`), which otherwise throws after the write was applied; `updateAndCount` and `deleteAndCount` return none. An `include` decodes every field of the related model and takes no `select`, so load those documents with their own query. Read and filter the field itself with `db.raw`.
   - An `_id`: `select` can leave it out of a read, but no filter or relation finds it, because both send subtype 0. Leave that model on Prisma 6 until the move to a Prisma 8 schema, or use `db.raw` for it.
   - At the move, `contract print` writes the Prisma 8 schema; change `Bytes` to `Uuid` there and follow case 1, 2 or 3.

## What settles it

- The refusal: ADR 315 says a calendar date "refuses to read a BSON date that is not at midnight UTC, naming the field, rather than drop its time". `Json` refuses what is not JSON and `Int64Number` what a number cannot hold. A `Uint8Array` cannot hold a subtype. The line in `scalar-types.md` describes today's behaviour and gives no reason for it.
- The name: ADR 322, rule 4 (amending ADR 257): an explicit type is named after the database type that stores it, and "a type with a data type of its own, which a column of another type stores, is named after that data type where the database has no column type for it". BSON has no UUID type of its own but names subtype 4 "UUID", so `Uuid` is the data type's name, as `DateString` is for a calendar date. ADR 257 makes the token of the codec id and the name agree. PostgreSQL's `Uuid` (`pg/uuid@1`) also reads as a string, and every target's name says what is stored.
- The coordinator of the MongoDB GA work agreed to both parts together, before GA.

## Considered

- Keep the limitation. The GA bar rules out a known silent loss, and refusing later would break users.
- `Bytes(subtype: 4)`. A UUID is a value people read and type as text; bytes with an option would leave them converting by hand, and PostgreSQL already set the pattern.
- A `Uint8Array` that carries its subtype, as Mongoose's buffers do. It is lost on any copy, so the loss is silent again.
- A convenience type. `Uuid` has one reading and one storage, so there is nothing to choose; ADR 316 lists `Uuid` among the types without one.

## Guidance for the build (open to challenge)

- `ObjectId` is the pattern to copy (`mongoObjectId`, `mongoObjectIdCodec` and their registrations) in `packages/3-targets/mongo/1-target/src/core/`; `mongo/calendar-date` is the precedent for a second data type on one BSON type. Find every place `ObjectId` is registered or listed by grep, and decide for each whether `Uuid` belongs there.
- The Prisma 6 reader maps to codecs and stays as it is. The generator `uuid()` belongs to another session, which will bind it to `mongo/uuid@1`; don't register one.
- The project on the contract's collection fields makes a change of data type a retyped field, so a plan from `Bytes` to `Uuid` asks (`projects/mongo-contract-fields/spec.md` on its branch). Don't change the planner here. I proposed to that project: the plan asks; `--convert` writes a data transform whose `check` finds the documents that don't fit, with the filter below; the text says that the server cannot rewrite the values and that a driver script must; an `_id`, which the planner skips today, gives a warning. What it settles on wins; until its change is on `main`, the planner plans nothing for such a field.
- The query builder sends values as given, so UUID text matches nothing there, silently, as `ObjectId` text does. Export the driver's `UUID` class from `@prisma/orm-mongo/bson` beside `ObjectId`, and say so where the docs tell users to use the driver's classes.
- `contract-ts/src/contract-builder.ts` holds a hand-written copy of the codec types.
- With the client option `promoteBuffers: true` the driver hands over a plain `Buffer` without its subtype, so nothing can be checked, `Bson` loses the subtype too, and `Uuid` could show the bytes of a subtype 3 value as a UUID. The first slice opens the database in one function with `forceServerObjectId: false`; add `promoteBuffers: false` there. Raw reads through Prisma then return `Binary` for such a client; document it with the other option, and list it in the upgrade instructions as a change for those clients. If that does not work, `Uuid` refuses a plain `Buffer`.
- Two copies of `bson` can be loaded, so test type tags, not `instanceof` (`hasBsonTypeTag`).
- `updateFirst`, `deleteFirst` and `upsert` decode the document they return, so a refusal there comes after the write was applied. That is true of every codec today; the docs of the refusal mention it, and the fix is not here.
- Look for the same loss elsewhere: any path that rebuilds a `Binary` from bytes.

## Acceptance criteria

Integration tests run against a real server, with a contract written in PSL and one in TypeScript where authoring matters.

1. A `Uuid` `_id` round-trips through `create`, `where`, `updateFirst`, `upsert` (insert and update), `include` (as the local and as the foreign key), `createAll`, `updateAll`, `deleteAll` and `deleteFirst`. `updateAll` sends raw `_id` values back without a codec. The stored value is subtype 4, read with the plain driver. Integration.
2. A document written by the plain driver with `new UUID()` is read and found by its text, in upper case and without hyphens too. Integration.
3. `Uuid[]`, `Uuid?` and a `Uuid` inside an embedded document read, write and filter. Integration.
4. Wrong text, a wrong type, subtype 0, 3 and a wrong length are refused with the messages above. Unit.
5. `Binary` refuses 2, 3, 4, 5 and 128, in a field, a list and an embedded document, with the payload above; 0 round-trips; `Bson` keeps 4 across a read and a write. Unit, and integration for 4 and 0.
6. PSL and TypeScript emit the same contract, `contract.d.ts` types the field `string` for reads and writes, and a managed collection created from it accepts the ORM's own documents. Integration.
7. With a passed-in client that sets `promoteBuffers: true`, criteria 1 and 5 hold for subtypes 4 and 0. Integration.
8. Each refusal test fails when the refusal is taken out.
9. Docs: `scalar-types.md` (table, the limitation removed, the validator note), the skill's `contract.md`, `error-reference.md`, 10. MongoDB Family where types are listed, the facade README (`UUID`, `promoteBuffers`), a dated note under MongoDB's table in ADR 322 (the table itself lists convenience types), and `mongo/uuid` where ADR 254 lists MongoDB's casts and text-valued types.
10. Upgrade instructions, through `record-upgrade-instructions`: what now fails, a query that finds affected documents before upgrading (MongoDB sorts binary values by length, then subtype, then bytes, so `{ $ne: null, $not: { $gte: UUID('00000000-0000-0000-0000-000000000000'), $lte: UUID('ffffffff-ffff-ffff-ffff-ffffffffffff') } }` finds every value that is not a UUID of subtype 4; run on 8.2.6 with subtypes 0, 3, 4 and 5, a short subtype 4 value, text, null and a missing field), and the four cases above. Every step was run on a real server, case 4 with a contract from `prisma6Schema`, a stored subtype 4 value and an included model that has the field.

## Not in this slice

A generator for UUIDs; encoding in the query builder, which sends values as given today (its own project); a type for subtype 3 or another subtype; how the planner treats two data types on one BSON type; an error at filter time when a `Bytes` field holds other subtypes.
