# MongoDB gets a `Uuid` type, and `Binary` stops dropping subtypes (TML-4384, TML-4381)

One pull request, so that the refusal never ships without the type that replaces it.

## Problem

MongoDB stores a binary value with a subtype, and subtype 4 means UUID. Drivers for Java, C# and Python store UUIDs that way, and they are a common `_id`. In Prisma 8 such a field can only be `Bytes` (the explicit type `Binary`):

- it reads as 16 raw bytes; writing them back stores subtype 0, so the value no longer equals the other UUIDs;
- `where({ deviceId: bytes })` sends subtype 0 and finds nothing;
- `Bson`, which our docs name as the way out, is refused on `_id`.

None of this gives an error. GitHub #30459.

## Behaviour after the change

**`Uuid`**, `field.scalar(type.Uuid())` in TypeScript, codec id `mongo/uuid@1`, with its own data type `mongo/uuid`, stored as BSON `binData`.

- It reads as a `string` in the canonical form: lower case, hyphenated 8-4-4-4-12.
- A write and a filter accept that form in either case, and 32 hexadecimal digits without hyphens, which are the texts the driver's own `UUID` accepts. At run time they also accept the driver's `UUID` (and a `Binary` of subtype 4 with 16 bytes), as an `ObjectId` field accepts an `ObjectId`. Anything else is `RUNTIME.ENCODE_FAILED` naming the field. Any version of UUID is accepted; the text is not checked for version or variant bits.
- A read refuses anything but subtype 4 with 16 bytes, with `RUNTIME.DECODE_FAILED`. Subtype 3, the old UUID form, is refused with its own words: drivers wrote its bytes in different orders, so the value cannot be known.
- It works as `_id`, in a list, in an embedded document, in `where` (object form, `MongoFieldFilter`, `$in`), in `include` as either key, in `upsert`, in update operations on lists, and as the codec of a prepared statement's parameter.
- In a contract, its value is the canonical text, and text casts to it, as `mongo/objectid` does.
- An enum over `Uuid` is refused where one over `ObjectId` is, for the same reason: a validator cannot list the value.
- The collection validator says `binData`. MongoDB's `$jsonSchema` cannot check a subtype, so a managed collection accepts any binary value from another writer; the codec refuses it on read. The docs say so.

**`Binary`** (and so `Bytes`) refuses to read any subtype but 0 with `RUNTIME.DECODE_FAILED`. The message names the subtype and what to use: `Uuid` for 4, `Bson` for any other. The envelope has `received: 'binData'` and `subtype`. The runtime already adds the field, the collection and the document id. Writes are unchanged.

- Subtype 2, the old generic binary, is refused too. Written back as 0 it no longer equals the original, and a filter does not match it. Go's and C#'s drivers accept 2 when reading plain bytes; we are stricter on purpose, by the rule below.
- A field of a Prisma 6 schema can be declared neither `Uuid` nor `Bson`, so the message must help there too: read the other fields with `select`, or move to a Prisma 8 schema and declare the type. The upgrade guidance has the exact steps.

## What settles it

- The refusal: ADR 315 says a calendar date "refuses to read a BSON date that is not at midnight UTC, naming the field, rather than drop its time". `Json` refuses what is not JSON and `Int64Number` what a number cannot hold. A `Uint8Array` cannot hold a subtype. The line in `scalar-types.md` describes today's behaviour and gives no reason for it.
- The name: ADR 322, rule 4 (amending ADR 257): an explicit type is named after the database type that stores it, and "a type with a data type of its own, which a column of another type stores, is named after that data type where the database has no column type for it". BSON has no UUID type of its own but names subtype 4 "UUID", so `Uuid` is the data type's name, as `DateString` is for a calendar date. ADR 257 makes the token of the codec id and the name agree. PostgreSQL's `Uuid` (`pg/uuid@1`) also reads as a string, and every target's name says what is stored.
- The coordinator of the MongoDB GA work agreed to both parts together, before GA.

## Considered

- Keep the limitation. The GA bar rules out a known silent loss, and refusing later would break users.
- `Bytes(subtype: 4)`. A UUID is a value people read and type as text; bytes with an option would leave them converting by hand, and PostgreSQL already set the pattern.
- A `Uint8Array` that carries its subtype, as Mongoose's buffers do. It is lost on any copy, so the loss is silent again.
- A convenience type. `Uuid` has one reading and one storage, so there is nothing to choose; PostgreSQL has none either.

## Guidance for the build (open to challenge)

- `ObjectId` is the pattern to copy (`mongoObjectId`, `mongoObjectIdCodec` and their registrations) in `packages/3-targets/mongo/1-target/src/core/`; `mongo/calendar-date` is the precedent for a second data type on one BSON type. Find every place `ObjectId` is registered or listed by grep, and decide for each whether `Uuid` belongs there.
- The Prisma 6 reader maps to codecs and stays as it is. The generator `uuid()` belongs to another session, which will bind it to `mongo/uuid@1`; don't register one.
- Changing a field from `Bytes` to `Uuid` leaves the validator the same, so check what the migration planner says about it. It must not convert or claim to convert data; existing subtype 0 values are then refused on read. The docs must say how to rewrite them.
- `temporaryValue` of a data type is used for backfills. MongoDB 8.0, our oldest supported server, has `$toUUID`; check it by running.
- With the client option `promoteBuffers: true` the driver hands over a plain `Buffer` without its subtype. `Binary` accepts it today. Nothing can be checked then, so accept it, for `Uuid` when it has 16 bytes, and say so in the docs.
- Two copies of `bson` can be loaded, so test type tags, not `instanceof` (`hasBsonTypeTag`).
- `updateFirst`, `deleteFirst` and `upsert` decode the document they return, so a refusal there comes after the write was applied. That is true of every codec today; the docs of the refusal mention it, and the fix is not here.
- Look for the same loss elsewhere: any path that rebuilds a `Binary` from bytes.

## Acceptance criteria

Integration tests run against a real server, with a contract written in PSL and one in TypeScript where authoring matters.

1. A `Uuid` `_id` round-trips through `create`, `where`, `updateFirst`, `upsert` (insert and update), `include` (as the local and as the foreign key) and `deleteFirst`. The stored value is subtype 4, read with the plain driver. Integration.
2. A document written by the plain driver with `new UUID()` is read and found by its text, in upper case and without hyphens too. Integration.
3. `Uuid[]`, `Uuid?` and a `Uuid` inside an embedded document read, write and filter. Integration.
4. Wrong text, a wrong type, subtype 0, 3 and a wrong length are refused with the messages above. Unit.
5. `Binary` refuses 2, 3, 4, 5 and 128, in a field, a list and an embedded document, with the payload above; 0 round-trips; `Bson` keeps 4 across a read and a write. Unit, and integration for 4 and 0.
6. PSL and TypeScript emit the same contract, `contract.d.ts` types the field `string` for reads and writes, and a managed collection created from it accepts the ORM's own documents. Integration.
7. Each refusal test fails when the refusal is taken out.
8. Docs: `scalar-types.md` (table, the limitation removed, the validator and `promoteBuffers` notes), the skill's `contract.md`, `error-reference.md`, 10. MongoDB Family where types are listed, and a dated amendment to ADR 322 that adds `Uuid` to MongoDB's table.
9. Upgrade instructions, through `record-upgrade-instructions`: what now fails, how to find affected documents before upgrading (a short script, because `$type: 'binData'` does not tell subtypes apart), what to declare, how to rewrite subtype 0 values if a field should become `Uuid`, and the steps for a Prisma 6 schema.

## Not in this slice

A generator for UUIDs; encoding in the query builder, which sends values as given today (its own project); a typed form for other subtypes; an error at filter time when a `Bytes` field holds other subtypes.
