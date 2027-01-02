---
type: Reference
title: "Scalar types"
description: "Every scalar type of PostgreSQL, SQLite, MySQL, MariaDB and MongoDB: its name in PSL and TypeScript, its codec id, what the database stores and what the application reads. The page also compares the types across databases and with the names in Prisma 6 and 7, and explains what each type refuses, how defaults are written, and how to work with a `BigNumber`."
x-belongs-to: "/design/subjects/types-and-values.md"
---

# Scalar types

> **This page isn't binding.** It belongs to [Types and values](../design/subjects/types-and-values.md), where you find what has been decided. <!-- recall -->

Each target names its scalar types after what the database stores ([ADR 257](../architecture%20docs/adrs/ADR%20257%20-%20Scalar%20types%20are%20named%20after%20the%20target%20on%20every%20surface.md)). This page lists every scalar type per target, then maps the types across targets by concept, with the Prisma 6/7 name for readers migrating a schema. Other docs link here rather than repeat the lists.

Columns: the PSL name, the TypeScript builder helper (inside the `defineContract` callback), the codec id recorded in `contract.json`, the storage type, and the application type a query reads and writes.

## MongoDB

| PSL name | TS helper | Codec id | Storage type (BSON) | Application type |
| --- | --- | --- | --- | --- |
| `BsonString` | `field.scalar(type.BsonString())` | `mongo/string@1` | `string` | `string` |
| `Int32` | `field.scalar(type.Int32())` | `mongo/int32@1` | `int` | `number` |
| `Int64BigInt` | `field.scalar(type.Int64BigInt())` | `mongo/int64@1` | `long` | `bigint` |
| `Int64Number` | `field.scalar(type.Int64Number())` | `mongo/int64Number@1` | `long` | `number` (safe-integer range) |
| `Double` | `field.scalar(type.Double())` | `mongo/double@1` | `double` | `number` |
| `Decimal128BigNumber` | `field.scalar(type.Decimal128BigNumber())` | `mongo/decimal128-bignumber@1` | `decimal` | `BigNumber` ([Decimal values](#decimal-values)) |
| `Decimal128` | `field.scalar(type.Decimal128())` | `mongo/decimal128@1` | `decimal` | `string` (decimal text without an exponent; a stored value with an extreme exponent such as `1E-6176` reads back as a digit string of about 6,100 characters) |
| `Bool` | `field.scalar(type.Bool())` | `mongo/bool@1` | `bool` | `boolean` |
| `DateJsDate` | `field.scalar(type.DateJsDate())` | `mongo/date@1` | `date` | `Date` |
| `DateInstant` | `field.scalar(type.DateInstant())` | `mongo/date-instant@1` | `date` | `Temporal.Instant` |
| `DateInstantString` | `field.scalar(type.DateInstantString())` | `mongo/date-instant-string@1` | `date` | `string`, the instant in UTC with three fraction digits |
| `DateString` | `field.scalar(type.DateString())` | `mongo/date-string@1` | `date` at midnight UTC | `string`, such as `2024-02-29` |
| `DateTemporal` | `field.scalar(type.DateTemporal())` | `mongo/date-temporal@1` | `date` at midnight UTC | `Temporal.PlainDate` |
| `TimeString` | `field.scalar(type.TimeString())` | `mongo/time-string@1` | `string` | `string`, such as `09:30:00.000` |
| `TimeTemporal` | `field.scalar(type.TimeTemporal())` | `mongo/time-temporal@1` | `string` | `Temporal.PlainTime` |
| `DurationString` | `field.scalar(type.DurationString())` | `mongo/duration-string@1` | `string` | `string`, an ISO 8601 duration |
| `ObjectId` | `field.scalar(type.ObjectId())` | `mongo/objectId@1` | `objectId` | `string` (hex) |
| `Binary` | `field.scalar(type.Binary())` | `mongo/binary@1` | `binData` of subtype 0 | `Uint8Array` |
| `Uuid` | `field.scalar(type.Uuid())` | `mongo/uuid@1` | `binData` of subtype 4 | `string`, such as `a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11` ([UUIDs and binary subtypes](#uuids-and-binary-subtypes)) |
| `PlainJson` | `field.scalar(type.PlainJson())` | `mongo/json@1` | `object`, `array`, `string`, `double`, `int`, `long`, `bool` or `null` | `JsonValue` |
| `Bson` | `field.scalar(type.Bson())` | `mongo/bson@1` | any BSON type; the validator does not constrain it (a list field must still be an array) | `BsonValue` |
| `Vector(length?)` | `field.scalar(type.Vector(length?))` | `mongo/vector@1` | `array` | `readonly number[]`; `length` types the field as a vector of that many numbers; a value written in the contract, such as a default, must have that length, and the length of a value the application writes or reads is not checked |

MongoDB has convenience types for its other scalars. Each is a type choice ([ADR 279](../architecture%20docs/adrs/ADR%20279%20-%20Convenience%20types%20choose%20an%20explicit%20type%20from%20their%20arguments.md)): its `storage` and `as` arguments choose one explicit type above, and the contract stores only that type. `storage` names the BSON type ([ADR 322](../architecture%20docs/adrs/ADR%20322%20-%20Each%20target%20declares%20the%20scalar%20convenience%20types%20over%20its%20own%20explicit%20types.md)).

| Convenience type | `as` | `storage` | Becomes |
| --- | --- | --- | --- |
| `Int(storage?)` | | `int` | `Int32` |
| `BigInt(as?, storage?)` | `bigint` (default), `number` | `long` | `Int64BigInt`, `Int64Number` |
| `Float(storage?)` | | `double` | `Double` |
| `Decimal(as?, storage?)` | `bigNumber` (default), `string` | `decimal` | `Decimal128BigNumber`, `Decimal128` |
| `Boolean(storage?)` | | `bool` | `Bool` |
| `Bytes(storage?)` | | `binData` | `Binary` |
| `String(storage?)` | | `string` | `BsonString` |
| `Json(storage?)` | | `bson` | `PlainJson` |

In TypeScript the same calls are `type.Int()`, `type.BigInt({ as: 'number' })`, `type.Decimal({ as: 'string' })`, `type.Json()` and so on. `Decimal128` keeps its name although BSON's `decimal` now has two explicit types ([ADR 322](../architecture%20docs/adrs/ADR%20322%20-%20Each%20target%20declares%20the%20scalar%20convenience%20types%20over%20its%20own%20explicit%20types.md#amendment-december-3-2026--a-bare-decimal-reads-a-bignumber)). `storage: bson` on `Json` means the value is stored as whichever BSON value fits it: an object, array, string, number, bool or null. It is not the `Bson` type, which takes any BSON value.

MongoDB has the convenience date and time types ([ADR 315](../architecture%20docs/adrs/ADR%20315%20-%20Each%20target%20declares%20the%20convenience%20date%20and%20time%20types%20over%20its%20own%20explicit%20types.md)). The defaults need no `Temporal`.

| Convenience type | `as` | `storage` | Becomes |
| --- | --- | --- | --- |
| `DateTime(as?, storage?)` | `jsDate` (default), `temporal`, `string` | `date` | `DateJsDate`, `DateInstant`, `DateInstantString` |
| `Date(as?, storage?)` | `string` (default), `temporal` | `date` | `DateString`, `DateTemporal` |
| `Time(as?, storage?)` | `string` (default), `temporal` | `string` | `TimeString`, `TimeTemporal` |
| `Duration(as?, storage?)` | `string` | `string` | `DurationString` |

`Date` is a calendar date, stored as a BSON date at midnight UTC, with the data type `mongo/calendar-date`; reading one at another time fails, naming the field. MongoDB's `Date` used to name the instant type that is now `DateTime`; the upgrade instructions rewrite it. A field still written `Date` keeps compiling: its TypeScript type becomes `string`, its contract changes, and `@onCreate(now())` on it writes today's date at midnight, not the instant. A write refuses digits below a millisecond. `@onCreate(now())` and `@onUpdate(now())` write the current value in each type's form, and `temporal.CreatedAt` and `temporal.UpdatedAt` are `DateTime`. The `Temporal` types need a global `Temporal` in the application; the MongoDB target's control entry sets the fallback for the commands. A duration is stored as written, so a filter on `PT60M` does not match a row written as `PT1H`.

`Json` holds a JSON value and nothing else: writing or reading a `Date`, `ObjectId`, `Decimal128`, `Binary` or other non-JSON BSON value inside it fails with the path of the value. `Bson` holds any BSON value, `Code`, `MinKey`, `MaxKey` and `BSONSymbol` included, and reads it back as the driver produces it: a stored regex as a native `RegExp` (a `BSONRegExp` appears only with a driver configured with `bsonRegExp: true`), and a `{ $ref, $id }` subdocument, which the driver reads as a `DBRef`, as that document. A write also accepts a `Uint8Array` or `Buffer`, stored as binData and read back as `Binary`, and refuses anything else outside `BsonValue` (a `Map`, `Set`, class instance, other typed array, or sparse-array hole) with its path. `BsonValue` and the write type `BsonInputValue` are exported from `@prisma/orm-mongo/value`. `Bson` returns numbers as the driver reads them: a stored `long` in the safe-integer range and an integral `double` read back as a JavaScript `number`, and writing that `number` back stores a BSON `int` when it fits in 32 bits. Wrap a value in `Long` or `Double` to keep its BSON type across a read and a write.

To find documents whose `Json` field holds a value `Json` refuses, before declaring the field `Json` on existing data or after other code has written to it, query the collection:

```js
db.<collection>.find({
  $or: [
    { <field>: { $exists: true, $not: { $type: ['object', 'array', 'string', 'double', 'int', 'long', 'bool', 'null'] } } },
    { <field>: { $elemMatch: { $not: { $type: ['object', 'array', 'string', 'double', 'int', 'long', 'bool', 'null'] } } } },
    { <field>: { $type: 'long', $gt: 9007199254740991 } },
    { <field>: { $type: 'long', $lt: -9007199254740991 } },
    { <field>: { $in: [NaN, Infinity, -Infinity] } },
  ],
})
```

The first clause checks the field's own value, and the second checks each element of the field when the value is an array. The last three clauses, for a `long` outside the safe-integer range and for `NaN` or an infinite `double`, match at both of those levels. The query misses exactly the values nested deeper: inside an object, inside an array of objects, or inside an array of arrays. Reading every document through the ORM finds those too, because the read fails with the path of the first such value. Change a field whose documents hold such values to `Bson`.

A field the ORM fills, such as `temporal.CreatedAt` or `DateTime @onCreate(now())`, added to a collection that already has documents needs a backfill; see [Execution defaults](../architecture%20docs/subsystems/10.%20MongoDB%20Family.md#execution-defaults).

A contract written in Prisma 8 PSL and one built with the TypeScript builder get the same collection validator, derived from the contract. A contract read from a Prisma 6 schema (`prisma6Schema`) gets no validator, so there the codecs' checks on read and write are the only ones.

### UUIDs and binary subtypes

MongoDB stores binary data with a subtype: 0 is plain bytes and 4 is a UUID. MongoDB compares the subtype too, so the same 16 bytes with subtype 0 and with subtype 4 are different values.

- **`Uuid`** holds a UUID as MongoDB drivers store it, subtype 4. It reads lower-case text with hyphens. A write and an ORM filter take that text in either case, with or without hyphens, or, at run time, the driver's `UUID`; the TypeScript type is `string`. Any UUID version is accepted. It can be an `_id`. A create must then give the value, because MongoDB fills a missing `_id` with an `ObjectId`: without it the call doesn't compile, and throws `ORM.FIELD_REQUIRED`.
- **`Bytes`** (`Binary`) holds plain bytes, subtype 0.
- **`Bson`** holds any subtype and reads it back as the driver's `Binary`. A field stored as `_id` cannot be `Bson`.

`Uuid` and `Bytes` refuse to read any other subtype, with `RUNTIME.DECODE_FAILED` naming the field, and the document if the read fetched its `_id`, because the value they return could not be written back as it was. This holds for the ORM, and for query builder rows whose fields are read by their types. Rows of `db.raw`, and of the query builder after a stage such as `group` or `lookup`, are not read by types: they hold the driver's `Binary`, with its subtype, and nothing is refused. What to know:

- **A filter for an equal value gives no error.** It sends the subtype of the field's type, so on a `Bytes` field it doesn't find a stored UUID, and on a `Uuid` field it doesn't find 16 plain bytes. An `upsert` then inserts a second document. A filter such as `$ne` can match them, and then reading the document fails. When other programs write a field too, check a `Uuid` field with the query below, and any field with the script's `count`, which shows every form.
- **A write can fail after it was applied.** `updateFirst`, `updateAll`, `upsert` and `deleteFirst` return the document, and read it after the change. `deleteAll` reads the documents first, so when it fails, nothing was deleted. `select` without the field avoids the error.
- **A Prisma 6 schema has no `Uuid`.** With `prisma6Schema`, leave the field out with `select`, and read it with `db.raw`, until the project moves to a Prisma 8 schema. `Unsupported("...")` is read as `Bson`, but it hides the field from the Prisma 6 client.
- **The collection validator can't check a subtype.** MongoDB's `$jsonSchema` knows only `binData`, so the database accepts any binary value another program writes to either field.

This `mongosh` query finds the documents whose field is not a UUID of subtype 4:

```js
const notUuid = {
  $ne: null,
  $not: {
    $gte: UUID('00000000-0000-0000-0000-000000000000'),
    $lte: UUID('ffffffff-ffff-ffff-ffff-ffffffffffff'),
  },
};
db.<collection>.find({ <field>: notUuid });
// a list
db.<collection>.find({ <field>: { $elemMatch: notUuid } });
```

#### Rewrite stored values as UUIDs

A field that should become `Uuid` may hold UUIDs as text, such as a Prisma 6 `String @default(uuid())`, or as the plain bytes a `Bytes` field wrote. This script, run with Node.js, rewrites both, for a field that holds one value.

It converts any 16 plain bytes. If some may come from an older driver, which stored UUIDs in a byte order of its own, it would make wrong UUIDs of them, without an error. It also doesn't handle an `_id`, a list, or subtype 3, and it stops at a duplicate when the field is unique. For all of those, use the script `mongo-uuids.mjs`: the upgrade guides in the `prisma-8` skill have it, with its instructions, under `mongo-bytes-reads-plain-bytes-only`.

```js
import { Binary, MongoClient, UUID } from 'mongodb';

const client = new MongoClient(process.env['DATABASE_URL']);
const users = client.db().collection('users');
const documents = users.find({ deviceId: { $ne: null } }, { batchSize: 1000 });
for await (const { _id, deviceId } of documents) {
  if (deviceId instanceof UUID) continue;
  const plain = deviceId instanceof Binary && deviceId.sub_type === 0;
  const value = plain ? deviceId.value() : deviceId;
  if (!UUID.isValid(value)) {
    console.log('left as it is:', _id, deviceId);
    continue;
  }
  await users.updateOne(
    { _id, deviceId },
    { $set: { deviceId: new UUID(value) } },
    { bypassDocumentValidation: true },
  );
}
await client.close();
```

- Stop the programs that use the field first: they neither read nor find the new values. If you can't, see [below](#if-the-programs-cant-be-stopped).
- Rewrite every field that refers to it, or that it refers to, as well: an `include` finds nothing when the two sides hold different forms.
- Make a backup first. The rewrite can't be undone, because nothing records which values were text or plain bytes.
- The database user needs `readWrite`, and also `dbAdmin`, for the right to bypass document validation.
- Compare some of the plain values with UUIDs you know first: any 16 bytes, such as a hash, become a UUID.

A `String` field can also stay as it is. To make it, or a `Bson` field, `Uuid`, rewrite the values, declare the type, and plan with `prisma migration plan --convert User.deviceId`. The values are already right, so delete the `dataTransform` from the new `migration.ts`, run the file, then `prisma db migrate`. `--convert` is refused for a field inside an embedded document: leave it out there, and the plan prints the warning `MIGRATION.DOCUMENTS_NOT_REWRITTEN`. The migration stops if a value is still text, but it doesn't notice plain bytes.

No plan or validator checks the stored values when a field changes from `Bytes` to `Uuid`, because to MongoDB both are binary data. For a field of a model, `migration plan` writes a migration without operations, and doesn't warn that stored values may not fit. Apply it, or `prisma db verify` fails. For a field of a composite type (`valueObject` in TypeScript) it prints `MIGRATION.DOCUMENTS_NOT_REWRITTEN`.

So in each of these cases, first count what the field holds, with `count` of `mongo-uuids.mjs` or the query above, against each database. If there are plain bytes, rewrite them, with one of the two scripts, before the application reads them. A document that still holds plain bytes makes the read fail with `RUNTIME.DECODE_FAILED`.

**Subtype 3** is the older form of a UUID, whose byte order depends on the driver that wrote it. The instructions of `mongo-uuids.mjs` say how to find out the order and convert the values. MongoDB's documentation has [an example of each order](https://www.mongodb.com/docs/languages/python/pymongo-driver/current/data-formats/uuid/).

#### If the programs can't be stopped

Declare the field `Bson` instead, and leave the values as they are. It reads UUIDs and plain bytes as the driver's `Binary`, and a filter asks for each:

```ts
import { UUID } from '@prisma/orm-mongo/bson';
import { MongoFieldFilter } from '@prisma/orm-mongo/query-ast/execution';
import { MongoParamRef } from '@prisma/orm-mongo/value';

const uuid = new UUID('a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11');
const forms = [uuid, uuid.buffer].map((form) => new MongoParamRef(form)); // a UUID, and plain bytes
await db.orm.users.where(MongoFieldFilter.in('deviceId', forms)).first();
```

This is for UUIDs and plain bytes in the usual byte order. If the field also holds text, it reads that as a string, and the filter needs the text too: `[uuid, uuid.buffer, uuid.toString()]`. That finds only lower-case text with hyphens, as `uuid()` of Prisma 6 writes it. It doesn't find another spelling, such as upper case or without hyphens, and gives no error, so add each spelling that the field holds. If an older driver wrote some of the values, so that `count` of `mongo-uuids.mjs` shows subtype 3, or if they are in that driver's order, both filters and writes differ: follow "Leave the field as it is" in the instructions of that script instead.

Write `uuid`, so that other programs find it, but plain bytes, `uuid.buffer`, as long as an old version of your application with a `Bytes` field runs, or text if its field is a `String`. A unique index takes each form for a value of its own, so look for all of them before you insert. An `include` finds only documents that hold the same form on both sides. An `_id` can't be `Bson`: read documents with such an `_id` with `db.raw`.

### Values through the Mongo ORM

- A whole number that Prisma writes to a `Double` field is stored as a BSON `double`, not an `int`, so `$type: 'double'` matches it. Another program may store a number as an `int`, a `long` or a `double` in an `Int`, `BigInt` or `Float` field if the field's type holds it exactly, and it can keep that type until Prisma sets the field, so `$type` tells such numbers apart. [ADR 367](../architecture%20docs/adrs/ADR%20367%20-%20The%20validator%20of%20a%20MongoDB%20collection%20accepts%20what%20the%20contract%27s%20types%20hold.md) has the exact ranges. An `Int32` field refuses a fraction or a number outside the signed 32-bit range with `RUNTIME.ENCODE_FAILED`.
- The update operations `inc` and `mul` exist on single-valued `Int32`, `Double`, `Int64BigInt`, `Int64Number`, `Decimal128BigNumber` and `Decimal128` fields and take the field's write type: a `number`, a `bigint` for `Int64BigInt` (`u.karma.inc(2n)`), a `BigNumber` for `Decimal128BigNumber` (`u.amount.inc(new BigNumber('0.5'))`), and decimal text for `Decimal128` (`u.balance.inc('0.5')`). They exist on nullable fields too. On a field missing from the document, `inc` sets it to the operand and `mul` sets it to zero; on a field that holds `null`, MongoDB refuses both and the update fails.
- A list field is encoded element by element through its element codec, so an `ObjectId[]` field stores hex strings as `ObjectId`s and an `Int64BigInt[]` field stores `bigint`s as `long`s.
- `create()` and `createAll()` return each document as stored, decoded as a read decodes it. The ORM computes it from the document it sent, without a second query: a `Bson` field comes back as a read returns it, and a nullable field left out comes back as `null`.
- A nullable field missing from a stored document reads as `null`, the same as one that holds `null`. A required one fails the read.
- A read refuses a stored value that the type does not hold with `RUNTIME.DECODE_FAILED`, such as text in an `Int`, an `ObjectId` in a `BsonString`, or a BSON `timestamp` in a `DateJsDate`. An `int`, a `long` and a `double` are read for each other when the field's type holds the value exactly; a `decimal` is read only by the `Decimal128` types ([ADR 356](../architecture%20docs/adrs/ADR%20356%20-%20A%20MongoDB%20read%20returns%20a%20value%20of%20the%20field's%20type,%20or%20fails.md#what-a-read-accepts)); [some reads don't do this yet](../architecture%20docs/adrs/ADR%20356%20-%20A%20MongoDB%20read%20returns%20a%20value%20of%20the%20field's%20type,%20or%20fails.md#not-reached-yet).
- A `MongoFieldFilter` passed to the ORM's `where()` compares the field's application value, encoded through the field's codec as the object form of `where()` is: a hex string or an `ObjectId` for an `ObjectId` field, UUID text for a `Uuid` field, a `bigint` for an `Int64BigInt` field. A value that is not a `MongoValue`, such as a `bigint` or an `ObjectId`, goes in a `MongoParamRef`: `MongoFieldFilter.gt('views', new MongoParamRef(5n))`. The query builder's `match()` does not know the field's codec and sends values as given, so compare there with the driver's classes, `ObjectId` and `UUID` from `@prisma/orm-mongo/bson`: `match((f) => f.deviceId.eq(new UUID(text)))`. The text itself matches nothing there, without an error.
- Each codec refuses a value of the wrong type with `RUNTIME.ENCODE_FAILED` naming the field, a list element included: a `null` in a `String[]` list, a string for a `Bool` field, an invalid `Date`, anything but a 24-digit hex string or an `ObjectId` for an `ObjectId` field, or text that is not a UUID for a `Uuid` field.
- A write refuses a value outside the field's enum and `null` for a field that is not nullable, with `RUNTIME.ENCODE_FAILED` naming the field. A filter accepts both, so it can find documents that hold one.
- The query builder (`@prisma/orm-mongo/query-builder`) sends the values it is given as they are, without a field's codec. To filter or write a `Date` (calendar date) or `DateTime(as: string)` field there, give the BSON date: `new Date('2024-02-29T00:00:00Z')`. A `Time` or `Duration` field holds a string, which is sent as given, so write a time as `09:30:00.000`. MongoDB refuses `09:30` in a managed collection. In a collection that isn't managed it is stored, a filter for the time doesn't find it, and a read of the field fails. A placeholder of a prepared statement (`db.prepare`) is encoded with the codec its declaration names, so a placeholder declared as `mongo/date-string@1` takes `'2024-02-29'`. The ORM encodes every value through the field's codec, except in an embedded model and in the operand of a filter operator such as `$elemMatch`. It sends those as given, so write a time as `09:30:00.000` there, too. [A read of an embedded model](../architecture%20docs/adrs/ADR%20356%20-%20A%20MongoDB%20read%20returns%20a%20value%20of%20the%20field%27s%20type,%20or%20fails.md#not-reached-yet) doesn't check the value yet, so it returns a stored `09:30` without an error.

## PostgreSQL

PostgreSQL's types have two layers ([ADR 279](../architecture%20docs/adrs/ADR%20279%20-%20Convenience%20types%20choose%20an%20explicit%20type%20from%20their%20arguments.md), [ADR 316](../architecture%20docs/adrs/ADR%20316%20-%20PostgreSQL%20scalars%20get%20convenience%20types.md)). Each explicit type in the last table below names one column type and one kind of value, after the database type (ADR 257). The convenience types `Int`, `BigInt`, `Float`, `Decimal`, `String`, `Boolean`, `Bytes`, `Json`, `DateTime`, `Date`, `Time` and `Duration` are named for what a field means, and each becomes one explicit type, chosen by its optional `as` and `storage` arguments: `as` is the value the application reads, and `storage` is the database type that stores it; any other argument, such as `precision` or `length`, is passed on to the explicit type. The contract stores only the explicit type, so `DateTime(as: temporal)` and `TimestamptzTemporal` emit the same contract, and so do `String(storage: varchar, length: 12)` and `Varchar(12)`.

| Convenience type | `as` | `storage` | Becomes |
| --- | --- | --- | --- |
| `Int(storage?)` | | `int4` (default) | `Int4` |
| | | `int2` | `Int2` |
| `BigInt(as?, storage?)` | `bigint` (default) | `int8` (default) | `Int8BigInt` |
| | `number` | `int8` | `Int8Number` |
| | `bigint` | `numeric` | `NumericBigInt` |
| `Float(storage?)` | | `float8` (default) | `Float8` |
| | | `float4` | `Float4` |
| `Decimal(as?, storage?, precision?, scale?)` | `bigNumber` (default) | `numeric` (default) | `NumericBigNumber` |
| | `string` | `numeric` | `NumericString` |
| `String(storage?, length?)` | | `text` (default) | `Text` |
| | | `varchar` | `Varchar` |
| | | `char` | `Char` |
| `Boolean(storage?)` | | `bool` (default) | `Bool` |
| `Bytes(storage?)` | | `bytea` (default) | `Bytea` |
| `Json(storage?)` | | `json` (default) | `PlainJson` |
| | | `jsonb` | `Jsonb` |

Positional arguments fill the arguments in the order the table shows, options first, so `Decimal(10, 2)` sets `as` to `10` and is refused at `as`. Write precision, scale and length by name: `Decimal(precision: 10, scale: 2)`, `String(storage: varchar, length: 12)`. `length` applies only to `varchar` and `char`: `String(length: 12)` is refused, because it chooses `Text`, which takes no length; write `String(storage: varchar, length: 12)`. An option's default does not depend on another option, so `BigInt(storage: numeric, as: number)` is refused at `storage`: no row stores a `number` as `numeric`.

`Json` is a `json` column, because `Json` is the name of that PostgreSQL type. PostgreSQL stores a `json` value as the text written, and has no equality operator and no index operator class for it, so a `json` field cannot be filtered by equality, and PostgreSQL refuses an index or a unique constraint on a `json` column. `Json(storage: jsonb)` is a `jsonb` column, which PostgreSQL stores in a binary form that supports all three; it does not keep the text as written: of duplicate keys only the last is kept, and key order and whitespace are not kept. The explicit type of a `json` column is `PlainJson`, because a convenience type and an explicit type cannot share a name. `PlainJson` appears in hover text, in this reference and in the refusal of `@db.Json`; the tools write `Json`.

| Convenience type | `as` | `storage` | Becomes |
| --- | --- | --- | --- |
| `DateTime(as?, storage?, precision?)` | `jsDate` (default) | `timestamptz` (default) | `TimestamptzJsDate`, precision 3 unless written |
| | `temporal` | `timestamptz` | `TimestamptzTemporal` |
| | `string` | `timestamptz` | `TimestamptzString` |
| | `jsDate` | `timestamp` | `TimestampJsDate`, precision 3 unless written |
| | `temporal` | `timestamp` | `TimestampInstant` |
| | `string` | `timestamp` | `TimestampString` |
| `Date(as?, storage?)` | `string` (default) | `date` (default) | `DateString` |
| | `temporal` | `date` | `DateTemporal` |
| `Time(as?, storage?, precision?)` | `string` (default) | `time` (default) | `TimeString` |
| | `temporal` | `time` | `TimeTemporal` |
| | `string` | `timetz` | `Timetz` |
| `Duration(as?, storage?, precision?)` | `string` (default) | `interval` (default) | `IntervalString` |
| | `parts` | `interval` | `IntervalParts` |

The arguments are written as bare names, by name or in this order: `DateTime(as: string, precision: 6)`, `DateTime(temporal, timestamp)`. A combination the table does not list, such as `Time(as: temporal, storage: timetz)` or `Date(as: jsDate)`, is refused at the argument that makes it invalid, naming the values it accepts; so is a `precision` the chosen type does not take. No default needs a global `Temporal`. In a TypeScript contract the helpers take the same arguments as one object, `type.DateTime({ as: 'string', precision: 6 })`, and are typed as the explicit type they choose; a combination the table does not list, or an argument the chosen type does not take, does not compile. An options object kept in a variable needs `as const`, so each option keeps its literal value: `const options = { as: 'string' } as const; type.DateTime(options)`.

The built-in names renamed during the release candidates are removed:

| Removed name | Replacement |
| --- | --- |
| `SmallInt` | `Int2` |
| `BigIntNumber` | `Int8Number` |
| `Numeric` | `NumericString` |
| `UnboundedInt` | `NumericBigInt` |
| `Real` | `Float4` |
| `VarChar` | `Varchar` |
| `VarBit` | `Varbit` |
| `sql.String(n)`, on every SQL target | `sql.Varchar(n)` |

The date and time types' old names `Timestamptz`, `Timestamp` and `Interval` are removed too. A schema may still declare a model, type, enum or `types {}` alias with one of these names, and then the name means that declaration. Where no declaration has the name, writing it is refused:

- As a field type, with `PSL_UNRESOLVED_REFERENCE`.
- As the base of a `types {}` alias written as a call, with or without arguments, such as `Numeric(10, 2)` or `Numeric()`, with `PSL_UNSUPPORTED_NAMED_TYPE_CONSTRUCTOR`.
- As the base of a `types {}` alias written as a bare name, such as `Numeric`, with `PSL_UNSUPPORTED_NAMED_TYPE_BASE`.

| PSL name | TS helper | Codec id | Storage type | Application type |
| --- | --- | --- | --- | --- |
| `Text` | `field.column(type.Text())` | `pg/text@1` | `text` | `string` |
| `Varchar(n?)`, `sql.Varchar(n)` | `field.column(type.Varchar(n))` | `sql/varchar@1` | `character varying` | `string` |
| `Char(n?)`, `sql.Char(n)` | `field.column(type.Char(n))` | `sql/char@1` | `character` | `string` |
| `Bool` | `field.column(type.Bool())` | `pg/bool@1` | `bool` | `boolean` |
| `Int2` | `field.column(type.Int2())` | `pg/int2@1` | `int2` | `number` |
| `Int4` | `field.column(type.Int4())` | `pg/int4@1` | `int4` | `number` |
| `Int8BigInt` | `field.column(type.Int8BigInt())` | `pg/int8@1` | `int8` | `bigint` |
| `Int8Number` | `field.column(type.Int8Number())` | `pg/int8number@1` | `int8` | `number` (safe-integer range) |
| `NumericBigInt` | `field.column(type.NumericBigInt())` | `pg/unboundedint@1` | `numeric` | `bigint` |
| `Float4` | `field.column(type.Float4())` | `pg/float4@1` | `float4` | `number` |
| `Float8` | `field.column(type.Float8())` | `pg/float8@1` | `float8` | `number` |
| `NumericBigNumber(p?, s?)` | `field.column(type.NumericBigNumber(p, s))` | `pg/numeric-bignumber@1` | `numeric` | `BigNumber` ([Decimal values](#decimal-values)) |
| `NumericString(p?, s?)` | `field.column(type.NumericString(p, s))` | `pg/numeric@1` | `numeric` | `string` (decimal text) |
| `TimestamptzTemporal(p?)` | `field.column(type.TimestamptzTemporal())` | `pg/timestamptz-temporal@1` | `timestamptz` | `Temporal.Instant` |
| `TimestamptzJsDate(p?)` | — | `pg/timestamptz-date@1` | `timestamptz` | `Date` |
| `TimestamptzString(p?)` | — | `pg/timestamptz-string@1` | `timestamptz` | `string` (ISO 8601) |
| `TimestampTemporal(p?)` | — | `pg/timestamp-temporal@1` | `timestamp` | `Temporal.PlainDateTime` |
| `TimestampString(p?)` | — | `pg/timestamp-string@1` | `timestamp` | `string` (ISO 8601) |
| `TimestampJsDate(p?)` | — | `pg/timestamp-date@1` | `timestamp` | `Date`, the stored date and time read as UTC |
| `TimestampInstant(p?)` | — | `pg/timestamp-instant@1` | `timestamp` | `Temporal.Instant`, the stored date and time read as UTC |
| `DateTemporal` | — | `pg/date-temporal@1` | `date` | `Temporal.PlainDate` |
| `DateString` | — | `pg/date-string@1` | `date` | `string` (ISO 8601) |
| `TimeTemporal(p?)` | — | `pg/time-temporal@1` | `time` | `Temporal.PlainTime` |
| `TimeString(p?)` | — | `pg/time-string@1` | `time` | `string` (ISO 8601) |
| `Timetz(p?)` | — | `pg/timetz@1` | `timetz` | `string` (ISO 8601) |
| `Uuid` | `field.column(type.Uuid())` | `pg/uuid@1` | `uuid` | `string` |
| `Inet` | — | `pg/inet@1` | `inet` | `string` |
| `IntervalParts(p?)` | — | `pg/interval@1` | `interval` | `{ months: number; days: number; micros: bigint }` |
| `IntervalString(p?)` | — | `pg/interval-string@1` | `interval` | `string`, the ISO 8601 duration, such as `P1Y2M` |
| `Bit(n?)` | — | `pg/bit@1` | `bit` | `string` (the bits as `0` and `1`) |
| `Varbit(n?)` | — | `pg/varbit@1` | `bit varying` | `string` (the bits as `0` and `1`) |
| `Xml` | — | `pg/xml@1` | `xml` | `string` |
| `Oid` | — | `pg/oid@1` | `oid` | `number`, from 0 to 4294967295 |
| `Money` | — | `pg/money@1` | `money` | `string` (decimal text with two fraction digits, such as `-1234.56`) |
| `PlainJson` | `field.column(type.PlainJson())` | `pg/json@1` | `json` | `JsonValue` |
| `Jsonb` | `field.column(type.Jsonb())` | `pg/jsonb@1` | `jsonb` | `JsonValue` |
| `Bytea` | `field.column(type.Bytea())` | `pg/bytea@1` | `bytea` | `Uint8Array` |
| `pg.enum(Name)` | — | `pg/enum@1` | the native enum type | `string` |

`TimestampJsDate` and `TimestampInstant` read the date and time a `timestamp` column stores as UTC, and write a value's UTC date and time with no offset, so a value the application writes reads back as the same instant whatever the time zone of the server, the session or the application. A database default is different: PostgreSQL fills a `timestamp` column's `@default(now())` in the session's time zone, so on a server whose `TimeZone` is not UTC that value reads back shifted by the zone's offset. `@onCreate(now())` writes the client's time in UTC and reads back unshifted. On a column read as a `Date` with a precision below 3, `now()` is rounded down to that precision, so the client holds the value the column stores. A `Date` holds milliseconds, so on a `TimestampJsDate` column with a precision above 3 a read drops the extra digits, and an equality filter with a value read back misses a row stored with microseconds. Use `TimestampInstant` or `TimestampString` to keep them. They refuse `infinity`, `-infinity` and a value after `+275760-09-13T00:00:00`, which no `Date` or `Temporal.Instant` holds, and name `TimestampString`, which holds them. `IntervalString` reads every `IntervalStyle` and writes an ISO 8601 duration; it refuses any other text on write.

A literal default of a date, time, interval or bytes type is written with the tag of its type, as in `@default(timestamptz`2024-01-01T00:00:00Z`)` or `@default(bytea`\x0102`)`; a quoted string is refused with a message that shows the tag. It is stored in the one form its data type stores, whichever codec the column uses and however the default was written, and a default with more fraction digits or more scale than its column holds is refused rather than rounded; [ADR 254](../architecture%20docs/adrs/ADR%20254%20-%20Data%20types%20and%20casts.md#date-and-time-types) states each form.

The tools that write a schema for you write the convenience types, with only the arguments that differ from the defaults, and the explicit type only where no convenience call becomes it, such as `TimestampTemporal` for a `timestamp` read as `Temporal.PlainDateTime`. An `int2` column is written `Int(storage: int2)`, `int8` is `BigInt`, `numeric(10,2)` is `Decimal(precision: 10, scale: 2)`, which reads a `BigNumber`, `varchar(12)` is `String(storage: varchar, length: 12)`, `float4` is `Float(storage: float4)`, `json` is `Json` and `jsonb` is `Json(storage: jsonb)`.

- `prisma orm init` writes `createdAt DateTime @default(now()) @onCreate(now())` and `updatedAt temporal.UpdatedAt` in a PSL schema, and `field.column(type.DateTime()).default(now()).onCreate(gen.now())` and `field.column(type.temporal.UpdatedAt())` in a TypeScript contract.
- `prisma contract infer` takes the default path for each column: a `timestamptz(3)` column is `DateTime`, a `timestamp(3)` column `DateTime(storage: timestamp)`, a `date` column `Date`, a `time(0)` column `Time(precision: 0)`, a `timetz` column `Time(storage: timetz)` and an `interval` column `Duration`. A column with no declared precision holds microseconds, as precision 6 does, so a `timestamptz` column is `DateTime(precision: 6)`; `db verify` and the migration planner count an omitted precision on a date or time column as 6. A `Date` holds milliseconds, so a timestamp column with more digits reads with them dropped, and a timestamp default with digits below a millisecond is written as its raw `sql` expression. To keep the digits, change the field to `DateTime(as: temporal)` or `DateTime(as: string)`. When the default-path type cannot read the column's own default as a row at all, as a `Date` cannot read `infinity` or `-infinity`, infer writes the first row, in the order the convenience type declares its rows, of the same storage whose type can, which for those values is `as: string`: a `timestamp(3)` column with `DEFAULT 'infinity'` is ``DateTime(as: string, storage: timestamp, precision: 3) @default(timestamp`infinity`)``. Infer reads only the default, not the rows: a row that stores `infinity` or `-infinity` in a column read as a `Date` fails to read with `RUNTIME.DECODE_FAILED`, so add `as: string` to such a field and keep its other arguments, such as `DateTime(as: string, storage: timestamp, precision: 3)` for a `timestamp(3)` column; `as: temporal` cannot hold those values either.
- `prisma contract print` writes each column as the convenience call that becomes its explicit type exactly, such as `DateTime(as: temporal)` for `TimestamptzTemporal`, and otherwise the explicit type.
- `prisma7Schema(...)` reads Prisma 7's `DateTime` as `TimestampJsDate(3)`, a `timestamp(3)` column read as a `Date` as Prisma 7 read it, printed `DateTime(storage: timestamp)`, and `@db.Timestamptz(p)` as `TimestamptzJsDate(p)`. It reads Prisma 7's `Decimal` as `NumericBigNumber(65, 30)`, printed `Decimal(precision: 65, scale: 30)`, and `@db.Decimal(p, s)` as `NumericBigNumber(p, s)`, so those fields read a `BigNumber`. It reads Prisma 7's `Json`, a `jsonb` column, as `Jsonb`, printed `Json(storage: jsonb)`, and `Json @db.Json` as `PlainJson`, printed `Json`.

On a column read as a `Date` (`TimestamptzJsDate`, `TimestampJsDate`, and `DateTime` at its default), a default with digits below a millisecond is refused: write it with a string or `Temporal` type, or as a `sql` expression. A TypeScript contract cannot write one, because its `.default()` takes a `Date`. `db verify` compares a default on such a column as the application reads it, so it does not see a difference smaller than a millisecond.

`temporal.CreatedAt` is `DateTime @onCreate(now())` and `temporal.UpdatedAt` is `DateTime @onCreate(now()) @onUpdate(now())`. Five types read and write `Temporal` values: `TimestamptzTemporal`, `TimestampTemporal`, `TimestampInstant`, `DateTemporal` and `TimeTemporal`, which the convenience types choose with `as: temporal`. Their TypeScript types come from `temporal-spec`, so a project needs no global `Temporal` declarations to type them. An application that uses them needs a global `Temporal`: on a runtime without one, such as Node.js 24, install it, for example with `import 'temporal-polyfill/full/global'`.

A text date or time type reads and writes ISO 8601, the form its data type stores: `TimestamptzString` reads `2024-01-01T00:00:00Z`, the instant in UTC, whatever the session's time zone; `TimestampString` reads `2024-01-01T12:34:56.5`; `DateString` reads `2024-01-01`; `TimeString` reads `12:34:56`; and `Timetz` reads `12:34:56+02:00`, or `12:34:56Z` for a zero offset. A year before 1 or after 9999 is a sign and six digits, as in `-000043-03-15` for 44 BC. `infinity` and `-infinity` read as those words. A value PostgreSQL holds beyond the range of the `Temporal` and `Date` types reads in the same shape: the time `24:00:00`, and a date with a seven-digit year, such as `+5874897-12-31`. A value written in another form PostgreSQL reads is stored as the value it names and reads back in ISO 8601: `2024-01-01 01:00:00+01` written to a `TimestamptzString` column reads back as `2024-01-01T00:00:00Z`; a literal default or enum member must be written in the stored form.

PostgreSQL prints a date or timestamp in the connection's `DateStyle`. The PostgreSQL target requires `DateStyle=ISO` on every session, and the PostgreSQL driver ensures it on every connection it uses: it starts each connection it opens with `DateStyle=ISO` as a startup option, after any `options` the URL or `PGOPTIONS` gives, which a `RESET ALL` keeps; on a `pg.Pool` or `pg.Client` you pass to Prisma, it sets `DateStyle=ISO` on each connection before first use, and again after a connection held for a transaction, an ORM operation or a Supabase role scope is released, one statement each time. When the driver could not ensure it, because a statement set a `DateStyle` other than `ISO` on a connection Prisma uses or a connection pooler dropped the startup option, every date and time codec that reads a date or timestamp, text, `Temporal` or `Date`, fails with `RUNTIME.DATE_STYLE_NOT_ISO`. Behind a connection pooler that refuses startup options, pass Prisma your own `pg.Pool`, which the driver sets with a statement instead; behind one that runs each statement on another server connection, also set `DateStyle=ISO` on the role or database (`ALTER ROLE <role> SET DateStyle = 'ISO'`).

PostgreSQL prints a `money` value in the connection's `lc_monetary` locale, with that locale's currency symbol and separators. `Money` reads the form the `C` locale prints: `$1,234.56` and `-$1,234.56` read as `"1234.56"` and `"-1234.56"`. Prisma does not set `lc_monetary`, so the database must print that form itself. `C`, `POSIX` and `en_US` do, and so does Prisma Postgres. Other locales do not: `en_GB` prints `£1,234.56` and `de_DE` prints `1.234,56 €`. Reading such a value fails with `RUNTIME.LC_MONETARY_NOT_C` rather than guess at another locale's text. To fix it, set the locale on the role or the database (`ALTER ROLE <role> SET lc_monetary = 'C'`), which applies to connections opened afterwards. Prisma sends a `Money` value as `numeric` and casts it to `money` in SQL, so a write does not depend on the locale's separators. PostgreSQL still scales the value by the locale's number of fraction digits, so a write is exact only under `C` or a locale with two fraction digits. Under a locale with none or three, such as `ja_JP` or `ar_KW`, a written value is stored in that locale's units (`1234.56` as 1235 under `ja_JP`); if you later change `lc_monetary` to `C`, values written before the change read back as wrong amounts with no error, so correct them first. A `money` value your own raw SQL selects as text prints in the database's own form. The CLI sets `lc_monetary` itself while it reads the database and applies migrations, so a `Money` default is read and stored the same under every locale.

`Xml` declares no equality, because PostgreSQL has no `=` operator for `xml`, so no enum or filter compares an `Xml` value. A `Money` default is written as a number, such as `@default(-1234.5)`, and stored with two fraction digits; a third fraction digit is refused rather than rounded. An `Oid` default is a whole number from 0 to 4294967295, and a write refuses any other number with `RUNTIME.ENCODE_FAILED`, since PostgreSQL would store `-1` as 4294967295.

## SQLite

An explicit type is named after the SQLite column type that stores it: `Text`, `Real` and `Blob`. `integer` is read by more than one codec of its data type, so those types carry the value too: `IntegerNumber` and `IntegerBigInt`. A type with a data type of its own, which a `text` column stores, is named after that data type, as ADR 315 and rule 7 of ADR 322 give it: `DecimalString`, `PlainJson` and the date and time types. `IntegerBoolean` is an exception that rule 7 records: `sqlite/boolean` is a data type of its own, which an `integer` column stores, and its name takes the form of the other `integer` types. Write a TypeScript field as `field.column(type.X())` with the type of the PSL name, such as `field.column(type.DateTime())`, or `field.column(...)` with a column type from `adapter/column-types`, which is named after the explicit type it gives: `integerNumberColumn`, `integerBigIntColumn`, `realColumn`, `decimalStringColumn`, `textColumn`, `integerBooleanColumn`, `blobColumn` and `plainJsonColumn`.

SQLite has convenience types for its scalars. Each is a type choice ([ADR 279](../architecture%20docs/adrs/ADR%20279%20-%20Convenience%20types%20choose%20an%20explicit%20type%20from%20their%20arguments.md)): its `storage` and `as` arguments choose one explicit type below, and the contract stores only that type. `storage` names the SQLite column type, and each convenience type has one ([ADR 322](../architecture%20docs/adrs/ADR%20322%20-%20Each%20target%20declares%20the%20scalar%20convenience%20types%20over%20its%20own%20explicit%20types.md)). A bare convenience type gives the codec its name gave before, except `Decimal`, which has its own codec `sqlite/decimal@1` where it used `sqlite/text@1`. `Boolean` is new on SQLite.

| Convenience type | `as` | `storage` | Becomes |
| --- | --- | --- | --- |
| `Int(storage?)` | | `integer` | `IntegerNumber` |
| `BigInt(as?, storage?)` | `bigint` (default), `number` | `integer` | `IntegerBigInt`, `IntegerNumber` |
| `Float(storage?)` | | `real` | `Real` |
| `Decimal(storage?)` | | `text` | `DecimalString` |
| `String(storage?)` | | `text` | `Text` |
| `Boolean(storage?)` | | `integer` | `IntegerBoolean` |
| `Bytes(storage?)` | | `blob` | `Blob` |
| `Json(storage?)` | | `text` | `PlainJson` |

In TypeScript the same calls are `type.Int()`, `type.BigInt({ as: 'number' })`, `type.Json()` and so on. `Int` and `BigInt(as: number)` are the same explicit type, `IntegerNumber`: a SQLite `integer` holds 64 bits either way, and both read a JavaScript `number` within its safe integer range. Its codec refuses a write that is not an integer within that range, such as `1.5`. A read of a stored number that is not an integer, such as a `real`, or of a stored blob raises `RUNTIME.DECODE_FAILED` naming the table and column. A stored integer outside the range raises `RUNTIME.DECODE_FAILED` naming the table and column too, in a row and through an `include()`. `BigInt` reads every 64-bit integer SQLite stores, in a row and through an `include()`, and refuses to write a `bigint` outside that range. A value read without an integer codec, such as a column of a raw SQL query, is a `number` within the safe integer range and an exact `bigint` outside it; reading an integer outside the range used to throw. `JSON.stringify` throws on a `bigint`, so print one with `String(value)`. The name `BigIntNumber`, which `IntegerNumber` replaced, is no longer accepted. `sql.Varchar(n)` and `sql.Char(n)` exist on every SQL target; SQLite accepts their length and does not enforce it. SQLite does not pad a `sql.Char(n)` value, so it is stored, compared and read with the spaces it was written with: `'a '` is read as `'a '`, and a filter on `'a'` does not find it. PostgreSQL pads the value to its length and the codec reads it without the padding, so there the same value is read as `'a'`.

SQLite has the convenience date and time types too ([ADR 315](../architecture%20docs/adrs/ADR%20315%20-%20Each%20target%20declares%20the%20convenience%20date%20and%20time%20types%20over%20its%20own%20explicit%20types.md)). SQLite has no date or time column types, so every one is stored as `text`, `storage` takes only `text`, and none takes a precision. The defaults need no `Temporal`. A bare `DateTime` is `DatetimeJsDate`, the type `DateTime` named before, so its contract is unchanged.

| Convenience type | `as` | Becomes | Stored text |
| --- | --- | --- | --- |
| `DateTime(as?, storage?)` | `jsDate` (default) | `DatetimeJsDate` | `2024-01-01T00:00:00.000Z`, the instant in UTC with three fraction digits |
| | `temporal` | `DatetimeTemporal` | |
| | `string` | `DatetimeString` | |
| `Date(as?, storage?)` | `string` (default) | `DateString` | `2024-02-29`, a year from 0000 to 9999 |
| | `temporal` | `DateTemporal` | |
| `Time(as?, storage?)` | `string` (default) | `TimeString` | `09:30:00.000`, always three fraction digits |
| | `temporal` | `TimeTemporal` | |
| `Duration(as?, storage?)` | `string` (default) | `DurationString` | an ISO 8601 duration, as written: `PT1H30M` |

A write stores the stored text: a value in another ISO 8601 form is converted, an instant's offset to UTC, and a digit below a millisecond is refused rather than rounded. `@default(now())` on a `Date` or `Time` column is `date('now')` or `strftime('%H:%M:%f','now')`, and `@onCreate(now())` and `@onUpdate(now())` write the current UTC value in each type's form. `temporal.CreatedAt` and `temporal.UpdatedAt` are `DateTime`. The `Temporal` types need a global `Temporal` in the application, as on PostgreSQL; the SQLite target's control entry sets the fallback for the commands. A duration is stored as written, so `DurationString` compares its text: a filter on `PT60M` does not match a row written as `PT1H`, as it does on PostgreSQL, and the field cannot be ordered. Write durations in one form if you filter on them.

| PSL name | TS helper | Codec id | Storage type | Application type |
| --- | --- | --- | --- | --- |
| `Text` | `field.column(type.Text())` | `sqlite/text@1` | `text` | `string` |
| `IntegerNumber` | `field.column(type.IntegerNumber())` | `sqlite/integer@1` | `integer` | `number` (safe-integer range) |
| `IntegerBigInt` | `field.column(type.IntegerBigInt())` | `sqlite/bigint@1` | `integer` | `bigint` |
| `Real` | `field.column(type.Real())` | `sqlite/real@1` | `real` | `number` |
| `DecimalString` | `field.column(type.DecimalString())` | `sqlite/decimal@1` | `text` | `string`, decimal text such as `"12.50"` |
| `IntegerBoolean` | `field.column(type.IntegerBoolean())` | `sqlite/boolean@1` | `integer` | `boolean` |
| `DatetimeJsDate` | — | `sqlite/datetime@1` | `text` | `Date` |
| `DatetimeTemporal` | — | `sqlite/datetime-temporal@1` | `text` | `Temporal.Instant` |
| `DatetimeString` | — | `sqlite/datetime-string@1` | `text` | `string`, the stored text |
| `DateString` | — | `sqlite/date-string@1` | `text` | `string` (ISO 8601) |
| `DateTemporal` | — | `sqlite/date-temporal@1` | `text` | `Temporal.PlainDate` |
| `TimeString` | — | `sqlite/time-string@1` | `text` | `string` (ISO 8601) |
| `TimeTemporal` | — | `sqlite/time-temporal@1` | `text` | `Temporal.PlainTime` |
| `DurationString` | — | `sqlite/duration-string@1` | `text` | `string`, an ISO 8601 duration |
| `PlainJson` | `field.column(type.PlainJson())` | `sqlite/json@1` | `text` | `JsonValue` |
| `Blob` | `field.column(type.Blob())` | `sqlite/blob@1` | `blob` | `Uint8Array` |
| `sql.Varchar(n)` | `field.column(type.sql.Varchar(n))` | `sql/varchar@1` | `character varying` | `string` |
| `sql.Char(n)` | `field.column(type.sql.Char(n))` | `sql/char@1` | `character` | `string` |

A `Decimal` column has the data type `sqlite/decimal`, stored as `text`. A write refuses text that is not a decimal, such as `"1e5"` or `""`, with `RUNTIME.ENCODE_FAILED`, and stores the text without leading zeros or a minus sign on zero; trailing zeros stay. Reading stored text that is not a decimal raises `RUNTIME.DECODE_FAILED`, naming the column. Text compares by its characters, so a `Decimal` field takes equality filters only: `"1.5"` and `"1.50"` are different values, and the field cannot be ordered, summed or averaged, has no `min` or `max` and takes no `like` filter. A default is written as text, `@default("12.50")`, or as a whole number, `@default(3)`; a number with a fraction, such as `@default(1.5)`, is refused, so write it as text. A new required `Decimal` column is filled with `'0'` in the rows a table already has.

A `Boolean` column has the data type `sqlite/boolean`, stored as `integer`: 1 for `true` and 0 for `false`, which is what SQLite's own `TRUE` and `FALSE` are. A write stores 1 or 0 and refuses a value that is not a boolean with `RUNTIME.ENCODE_FAILED`. A read gives `false` for 0 and `true` for 1, and raises `RUNTIME.DECODE_FAILED`, naming the column, for any other stored value, such as `2` or the text `'yes'`. A `Boolean` field takes equality filters; it cannot be ordered, summed or averaged and has no `min` or `max`. A default is written `@default(true)` or `@default(false)`, which a migration writes as `DEFAULT 1` or `DEFAULT 0`, and a new required `Boolean` column is filled with 0, `false`, in the rows a table already has.

A `DateTime` default is written with the `datetime` tag, as in ``@default(datetime`2024-01-01T00:00:00Z`)``, a `Date`, `Time` or `Duration` default with the `date`, `time` or `duration` tag, and a `Json` default with the `json` tag. A `DateTime` column has the data type `sqlite/datetime`, a `Date` column `sqlite/date`, a `Time` column `sqlite/time`, a `Duration` column `sqlite/duration` and a `Json` column `sqlite/json`, all stored as `text`. A `DateTime` default is stored as the instant in UTC with three fraction digits, the text every row holds, however it was written; [ADR 254](../architecture%20docs/adrs/ADR%20254%20-%20Data%20types%20and%20casts.md#date-and-time-types) states the form and the text it takes.

## MySQL and MariaDB

MariaDB shares MySQL's types, so everything in this section holds for both servers unless it names one. Write a TypeScript field as `field.column(type.X())` with the type of the PSL name, such as `field.column(type.Decimal({ precision: 10, scale: 2 }))` or `field.column(type.Bool())`. `sql.Varchar(n)` and `sql.Char(n)` exist on every SQL target.

MySQL has convenience types for its scalars. Each is a type choice ([ADR 279](../architecture%20docs/adrs/ADR%20279%20-%20Convenience%20types%20choose%20an%20explicit%20type%20from%20their%20arguments.md)): its `storage` and `as` arguments choose one explicit type below, and the contract stores only that type ([ADR 322](../architecture%20docs/adrs/ADR%20322%20-%20Each%20target%20declares%20the%20scalar%20convenience%20types%20over%20its%20own%20explicit%20types.md)). `storage` names the MySQL column type. An explicit type is named after its column type, or, where that would be a convenience name, after the second name MySQL also gives the column type and PostgreSQL's explicit type already uses: `INT4`, `INT8`, `FLOAT8`, `NUMERIC` and `BOOL`. So a `storage` value and the explicit type it gives often differ: `Float(storage: double)` is `Float8`. `Int`, `BigInt` and `String` give the codecs they gave before, so no contract changes.

| Convenience type | `as` | `storage` | Becomes | Column |
| --- | --- | --- | --- | --- |
| `Int(storage?)` | | `int` | `Int4` | `int` |
| `BigInt(as?, storage?)` | `bigint` (default), `number` | `bigint` | `Int8BigInt`, `Int8Number` | `bigint` |
| `Float(storage?)` | | `double` | `Float8` | `double` |
| `Decimal(as?, storage?, precision?, scale?)` | `bigNumber` (default) | `decimal` | `NumericBigNumber(p, s)`, `p` 65 and `s` 30 where not written | `decimal(p,s)` |
| | `string` | `decimal` | `NumericString(p, s)`, `p` 65 and `s` 30 where not written | `decimal(p,s)` |
| `String(storage?, length?)` | | `varchar` (default), `text` | `Varchar(191)` unless `length` is written, `Text` | `varchar(n)`, `text` |
| `Boolean(storage?)` | | `tinyint` | `Bool` | `tinyint(1)` |
| `Bytes(storage?)` | | `longblob` | `Longblob` | `longblob` |
| `Json(storage?)` | | `json` | `PlainJson` | `json`; on MariaDB `longtext` with a `json_valid` check |

```prisma
model Product {
  id        Int                              @id @default(autoincrement())
  name      String
  price     Decimal(precision: 10, scale: 2)
  rating    Float
  sold      BigInt(as: number)               @default(0)
  inStock   Boolean                          @default(true)
  thumbnail Bytes
  details   Json
  notes     String(storage: text)?
}
```

`Float` takes `storage: double` only. A MySQL `float` column reads back from a row rounded to six significant digits and never matches an equality filter on a number, so Prisma does not write one yet. A `double` holds every JavaScript number but `NaN` and the infinities, which a write refuses with `RUNTIME.ENCODE_FAILED`; `-0` is written as `0`.

A bare `Decimal` is `decimal(65,30)`. MySQL's own bare `decimal` is `decimal(10,0)`, which holds no digits after the point; `NumericString` and `NumericBigNumber` written without arguments are that column: the contract's storage records `precision: 10` and `scale: 0` for them, as it does for `NumericString(10)` and `NumericBigNumber(10)`. A `Decimal` call always records a precision and a scale, 65 and 30 where they are not written, so the `Decimal` call that creates a `decimal(10,0)` column writes both: `Decimal(precision: 10, scale: 0)` for a `BigNumber`, or `Decimal(as: string, precision: 10, scale: 0)` for decimal text. Each records the same storage as the explicit type written without arguments. A default on a `decimal(10,0)` column is stored as the column prints it, so `@default("12.0")` is `12`, and one with digits after the point, such as `@default("12.5")`, is refused. A `Decimal(as: string)` is decimal text, read as the server prints it, padded to the column's scale: `"1.5"` written to a `decimal(10,2)` reads `"1.50"`, and a filter on `"1.5"` finds it. A bare `Decimal` reads the same text as a `BigNumber`, which prints `1.5` ([Decimal values](#decimal-values)); it refuses `NaN` and the infinities, which a MySQL decimal does not hold. The rules for sending a value, which follow, hold for both. Every value the column holds can be written and filtered. Every value of a `Decimal` that a query writes or compares is sent as `CAST(? AS DECIMAL(65,s))`, because both servers compare a text value inside `in` as a floating-point number, so `in(['0.1', '0.2'])` would find a stored `0.100000000000000000000000000001`. `s` is the number of digits after the point that can be sent for the column: 30 for a column with at most 35 digits before the point, and fewer for a wider one, so that the cast holds every value of the column. A value with more than `s` digits after the point, or more than `65 − s` before it, is refused with `RUNTIME.ENCODE_FAILED`, as is text that is not a decimal, such as `"1e5"`. Any other value is sent unchanged: a write with more digits after the point than the column's scale is rounded to the column by the server, and a filter value is compared as written, so `"1.005"` does not find a stored `"1.01"` in a `decimal(10,2)`. To round a `BigNumber` to the digits a column can be sent, use its `dp` method ([Decimal values](#decimal-values)). For a `decimal(65,0)`, `s` is 0, so `"1.5"` is refused. For a `decimal(64,0)`, `s` is 1, so `"1.5"` is written as `2` and `"1.25"` is refused. A prepared statement's `Decimal` parameter is cast with the type parameters its declaration gives. Declared as `'mysql/decimal@1'` or `'mysql/decimal-bignumber@1'` alone, it belongs to no column and is cast to the widest decimal, with `s` 30, so it refuses a value with more than 35 digits before the point. Declare it with the precision and scale of the column it is compared with, as in `{ codecId: 'mysql/decimal@1', typeParams: { precision: 65, scale: 0 } }`. In raw SQL, `param(value, { codecId: 'mysql/decimal@1' })` takes no precision, so it is cast the same way. To send a wider value, pass it as text without `param()` and cast it in the SQL to the type of the column it is compared with or written to. For a `decimal(65,0)` column that is ``db.raw.sql`SELECT id FROM Ledger WHERE wide = CAST(${value} AS DECIMAL(65,0))` ``. A cast to a type with fewer digits after the point than the value has rounds the value without an error. Text sent this way is cast only where the SQL casts it, and both servers compare text with a decimal inside `IN`, and MariaDB inside `BETWEEN`, as a floating-point number. A `Decimal` takes equality, ordering, `sum`, `min` and `max`, and has no `avg`: MySQL and MariaDB cut a decimal mean to nine digits after the point when they group through a temporary table, so it depends on the query plan. The `sum` of a `decimal(p,s)` is a `decimal(min(65, p + 22), s)`: `s` digits after the point and up to 22 more digits before it than the column, at most 65 in all. A total is exact while it fits those 65 digits. A column of more than 43 digits leaves its total fewer than 22 extra digits, and none for a 65-digit column such as a bare `Decimal`, where two rows can need more. Such a total may come back as the largest value of its type, with no error or warning: the server caps it whenever it groups the rows through a temporary table, which depends on the query plan, not on the query alone. For example, a `groupBy` on a column without an index is capped on both servers, and so is an `include()` over several parents on MariaDB. Only a total with no grouping is always exact: a `groupBy` on a column with an index is exact when the server reads the groups from the index, and capped when it chooses a temporary table, as it can when the query also filters on another column. Do not rely on a decimal `sum` that could need more than 65 digits.

A `scale` larger than the `precision` is refused. An unwritten `scale` of `Decimal` is 30 even when `precision` is written: `Decimal(precision: 40)` is `decimal(40,30)`, which holds 10 digits before the point, and `Decimal(precision: 10)` is refused. This differs from PostgreSQL, where `Decimal(precision: 40)` has a scale of 0, and from MySQL's own `decimal(40)` and `NumericString(40)`, which have a scale of 0. Write both `precision` and `scale`, as in `Decimal(precision: 40, scale: 0)`, to get the same column on every target.

`BigInt(as: number)` reads a `bigint` column as a JavaScript `number` and refuses a value outside ±(2^53 − 1) on write, and on read with `RUNTIME.DECODE_FAILED` naming the column. `count`, a `sum` of integers and a `min` or `max` of such a column read as a `number` too and are refused the same way past that range; use `countBigInt` or `sumBigInt`, or declare the field `BigInt`, which reads a `bigint`.

`String` is `varchar(191)`, which MySQL can index. `String(storage: text)` is a `text` column, of up to 65,535 bytes. Both compare by the database's default collation. With each server's own default that is without regard to case, and MySQL compares trailing spaces where MariaDB ignores them; a database created with another collation, such as `utf8mb4_bin`, compares by its rules.

A `Boolean` is a `tinyint(1)` holding 0 or 1, which is what MySQL writes for `TRUE` and `FALSE`. Both servers store any small integer in the column, but `= TRUE` matches only 1, so a read of any value other than 0 or 1 raises `RUNTIME.DECODE_FAILED` naming the column, in a row and through an `include()`. A `Boolean` field takes equality filters. A default is `@default(true)` or `@default(false)`, which a migration writes as `DEFAULT 1` or `DEFAULT 0`.

A `Bytes` value is a `Uint8Array`. It takes equality filters and ordering, which compares bytes one by one. A default is written with the `longblob` tag and hex text, ``@default(longblob`00ff`)``, which a migration writes as `DEFAULT (X'00ff')`; ``@default(longblob``)`` is an empty value. Introspection reads a bytes default as the bytes a row of the column holds: a default written as text, such as `DEFAULT ('abc')`, is its UTF-8 bytes.

A `Json` value is the JSON document. A write refuses a value that is not plain JSON, such as a `Date`, a `bigint` or `NaN` at any depth, with `RUNTIME.ENCODE_FAILED` naming its path. JSON `null` reads as `null`, as SQL `NULL` does; writing `null` writes SQL `NULL`, which a required field refuses. MySQL stores a document in a normal form: it sorts the keys of an object, keeps the last of duplicate keys, and reads `1e2` as `100.0`. MariaDB stores the text as written. A `Json` field has no equality filter and no ordering, as PostgreSQL's `json` has none. A default is written with the `json` tag, ``@default(json`{"a": 1}`)``, which a migration writes as `DEFAULT ('{"a":1}')`. On MariaDB a `json` column is `longtext COLLATE utf8mb4_bin` with a column check `json_valid(col)`; introspection reports that column as `json`.

A `Bytes`, `Json` or `String(storage: text)` field cannot be an `@id`, and on MySQL it cannot be `@unique` or `@@unique` either. MySQL needs a prefix length to index a `longblob` or `text` column, which Prisma does not write, and indexes a `json` column only through a generated column. Nothing refuses these before `db migrate`, which fails with `MIGRATION.EXECUTION_FAILED`: "BLOB/TEXT column 'key' used in key specification without a key length" for bytes and text, and "JSON column 'key' supports indexing only via generated columns on a specified JSON path" on MySQL for JSON. MariaDB refuses the primary key the same way, with the bytes and text message for all three, and accepts a unique constraint on these columns, which it keeps as a hash; on a `Json` field it compares the stored text.

A text, bytes or JSON default is written as an expression, such as `DEFAULT ('x')`, because MySQL accepts no plain literal default on those columns. MariaDB reports a default holding a character outside three-byte UTF-8, such as an emoji, with `?` in its place, so such a default on a text or JSON field does not verify on MariaDB. MySQL's migration planner does not change a column's type yet, so changing a field between these types is reported by `db verify` and refused by `migration plan`.

MySQL has the convenience date and time types ([ADR 315](../architecture%20docs/adrs/ADR%20315%20-%20Each%20target%20declares%20the%20convenience%20date%20and%20time%20types%20over%20its%20own%20explicit%20types.md)). The defaults need no `Temporal`. A bare `DateTime` is `DatetimeJsDate(3)`, a `datetime(3)` column, the type `DateTime` named before, so its contract is unchanged.

| Convenience type | `as` | `storage` | Becomes |
| --- | --- | --- | --- |
| `DateTime(as?, storage?, precision?)` | `jsDate` (default), `temporal`, `string` | `datetime` (default), `timestamp` | `DatetimeJsDate(3)`, `DatetimeTemporal(6)`, `DatetimeString(6)`, `TimestampJsDate(3)`, `TimestampTemporal(6)`, `TimestampString(6)` |
| `Date(as?, storage?)` | `string` (default), `temporal` | `date` | `DateString`, `DateTemporal` |
| `Time(as?, storage?, precision?)` | `string` (default), `temporal` | `time` | `TimeString(6)`, `TimeTemporal(6)` |
| `Duration(as?, storage?)` | `string` | `varchar` | `DurationString` |

The precision in brackets is the default when none is written. Every instant is read and written as UTC. The driver sets each session's `time_zone` to `+00:00`; a raw `SET time_zone` stays on its pooled connection, and MySQL then shifts every `timestamp` value and `now()` default on that connection. Set it back to `+00:00` after the raw queries that need another zone. `datetime` and `date` hold the years 1000 to 9999, and `timestamp` holds 1970-01-01T00:00:01Z to 2038-01-19T03:14:07.999999Z; a value outside them is refused on write. `Time` is a time of day, so a value outside 00:00:00 to 23:59:59.999999 is refused on write and on read, although MySQL's `time` holds more. A written value with more fraction digits than its column holds is cut to the column's precision, because MySQL would round it, possibly into the next day. A value with digits below a microsecond, such as a `Temporal.Instant` ending in `.123456789`, is refused with `RUNTIME.ENCODE_FAILED` whatever its column's precision; round it to microseconds first. A `jsDate` type reads a JavaScript `Date`, which holds milliseconds, so it drops the microseconds of a row another client wrote to a column of precision 4 to 6, and a filter or write-back with that `Date` does not match the row; read such a column with `as: temporal` or `as: string`. A column with no written precision holds whole seconds, so a value written to it is cut to the second. `@default(now())` is `CURRENT_TIMESTAMP(p)`, `CURRENT_DATE` or `CURRENT_TIME(p)` by the column's type. `temporal.CreatedAt` and `temporal.UpdatedAt` are `DateTime`. The `Temporal` types need a global `Temporal` in the application; the MySQL target's control entry sets the fallback for the commands. A duration is stored as written, so a filter on `PT60M` does not match a row written as `PT1H`. MySQL's migration planner does not change a column's type yet, so changing a field between these types is reported by `db verify` and refused by `migration plan`.

| PSL name | TS helper | Codec id | Storage type | Application type |
| --- | --- | --- | --- | --- |
| `Int4` | `field.column(type.Int4())` | `mysql/int@1` | `int` | `number` |
| `Int8BigInt` | `field.column(type.Int8BigInt())` | `mysql/bigint@1` | `bigint` | `bigint` |
| `Int8Number` | `field.column(type.Int8Number())` | `mysql/bigintnumber@1` | `bigint` | `number` (safe-integer range) |
| `Float8` | `field.column(type.Float8())` | `mysql/double@1` | `double` | `number` |
| `NumericBigNumber(p?, s?)` | `field.column(type.NumericBigNumber(p, s))` | `mysql/decimal-bignumber@1` | `decimal(p,s)` | `BigNumber` ([Decimal values](#decimal-values)) |
| `NumericString(p?, s?)` | `field.column(type.NumericString(p, s))` | `mysql/decimal@1` | `decimal(p,s)` | `string`, decimal text such as `"12.50"` |
| `Varchar(n)` | `field.column(type.Varchar(n))` | `sql/varchar@1` | `varchar(n)` | `string` |
| `Text` | `field.column(type.Text())` | `mysql/text@1` | `text` | `string` |
| `Bool` | `field.column(type.Bool())` | `mysql/boolean@1` | `tinyint(1)` | `boolean` |
| `Longblob` | `field.column(type.Longblob())` | `mysql/longblob@1` | `longblob` | `Uint8Array` |
| `PlainJson` | `field.column(type.PlainJson())` | `mysql/json@1` | `json` | `JsonValue` |
| `DatetimeJsDate(p?)` | — | `mysql/datetime@1` | `datetime(p)` | `Date` |
| `DatetimeTemporal(p?)` | — | `mysql/datetime-temporal@1` | `datetime(p)` | `Temporal.Instant` |
| `DatetimeString(p?)` | — | `mysql/datetime-string@1` | `datetime(p)` | `string`, the instant in UTC (ISO 8601) |
| `TimestampJsDate(p?)` | — | `mysql/timestamp-date@1` | `timestamp(p)` | `Date` |
| `TimestampTemporal(p?)` | — | `mysql/timestamp-temporal@1` | `timestamp(p)` | `Temporal.Instant` |
| `TimestampString(p?)` | — | `mysql/timestamp-string@1` | `timestamp(p)` | `string`, the instant in UTC (ISO 8601) |
| `DateString` | — | `mysql/date-string@1` | `date` | `string` (ISO 8601) |
| `DateTemporal` | — | `mysql/date-temporal@1` | `date` | `Temporal.PlainDate` |
| `TimeString(p?)` | — | `mysql/time-string@1` | `time(p)` | `string` (ISO 8601) |
| `TimeTemporal(p?)` | — | `mysql/time-temporal@1` | `time(p)` | `Temporal.PlainTime` |
| `DurationString` | — | `mysql/duration-string@1` | `varchar(191)` | `string`, an ISO 8601 duration |
| `sql.Varchar(n)` | `field.column(type.sql.Varchar(n))` | `sql/varchar@1` | `varchar(n)` | `string` |
| `sql.Char(n)` | `field.column(type.sql.Char(n))` | `sql/char@1` | `char(n)` | `string` |

A number default is written as a number, such as `@default(1.5)` on a `Decimal` or `Float`, and a `Decimal` default may also be quoted text, `@default("0.07")`; it is stored as the column prints it, and one with more digits after the point than the column's scale is refused. A date, time, bytes or JSON default is written with the tag of its column type: `datetime`, `timestamp`, `date`, `time`, `duration`, `longblob` or `json`, as in ``@default(datetime`2024-01-01T00:00:00`)``. [ADR 254](../architecture%20docs/adrs/ADR%20254%20-%20Data%20types%20and%20casts.md#date-and-time-types) states the stored form of each.

## Across targets

The PSL name on each target for a concept, and the Prisma 6/7 name a migrating schema uses. A dash means the target has no scalar type for the concept.

| Concept | Prisma 6/7 name | PostgreSQL | SQLite | MySQL | MongoDB |
| --- | --- | --- | --- | --- | --- |
| 32-bit integer | `Int` (on MongoDB, `Int @db.Int`) | `Int` (an `Int4`) | — (`Int` stores a 64-bit `integer`) | `Int` (an `Int4`) | `Int` (an `Int32`) |
| 64-bit integer | `BigInt` | `BigInt` (an `Int8BigInt`) | `BigInt` (an `IntegerBigInt`) | `BigInt` (an `Int8BigInt`) | `BigInt` (an `Int64BigInt`) |
| 64-bit integer read as a `number` | `Int` on MongoDB, which Prisma 6 stores as a BSON long | `BigInt(as: number)` | `BigInt(as: number)` (an `IntegerNumber`) | `BigInt(as: number)` (an `Int8Number`) | `BigInt(as: number)` (an `Int64Number`) |
| double | `Float` | `Float` | `Float` (a `Real`) | `Float` (a `Float8`) | `Float` (a `Double`) |
| decimal | `Decimal` | `Decimal` (a `NumericBigNumber`) | `Decimal` (a `DecimalString`) | `Decimal` (a `NumericBigNumber(65, 30)`) | `Decimal` (a `Decimal128BigNumber`) |
| decimal read as text | — | `Decimal(as: string)` (a `NumericString`) | `Decimal` | `Decimal(as: string)` (a `NumericString(65, 30)`) | `Decimal(as: string)` (a `Decimal128`) |
| boolean | `Boolean` | `Boolean` | `Boolean` (an `IntegerBoolean`) | `Boolean` (a `Bool`) | `Boolean` (a `Bool`) |
| timestamp | `DateTime` | `DateTime` (a `TimestamptzJsDate(3)`) | `DateTime` (a `DatetimeJsDate`) | `DateTime` (a `DatetimeJsDate(3)`) | `DateTime` (a `DateJsDate`) |
| calendar date | `DateTime @db.Date` (on MongoDB an instant; see below) | `Date` (a `DateString`) | `Date` (a `DateString`) | `Date` (a `DateString`) | `Date` (a `DateString`) |
| time of day | `DateTime @db.Time` | `Time` (a `TimeString`) | `Time` (a `TimeString`) | `Time` (a `TimeString(6)`) | `Time` (a `TimeString`) |
| duration | — | `Duration` (an `IntervalString`) | `Duration` (a `DurationString`) | `Duration` (a `DurationString`) | `Duration` (a `DurationString`) |
| text | `String` | `String` | `String` (a `Text`) | `String` (a `Varchar(191)`) | `String` (a `BsonString`) |
| bytes | `Bytes` | `Bytes` | `Bytes` (a `Blob`) | `Bytes` (a `Longblob`) | `Bytes` (a `Binary`) |
| JSON | `Json` (a `jsonb` column on PostgreSQL) | `Json` (a `PlainJson`), `Json(storage: jsonb)` (a `Jsonb`) | `Json` (a `PlainJson`) | `Json` (a `PlainJson`) | `Json` (a `PlainJson`) |
| any value | `Unsupported("...")` (MongoDB) | — | — | — | `Bson` |
| ObjectId | `String @db.ObjectId` (MongoDB) | — | — | — | `ObjectId` |

A Prisma 6 MongoDB schema read with `prisma6Schema` may keep its native types. Each native type Prisma 6.19 accepts gives the field the MongoDB type of what Prisma 6 stores: `Int @db.Int` is `Int32`, `Int @db.Long` is `Int64Number` like a plain `Int`, `BigInt @db.Long` is `Int64BigInt`, `Bytes @db.ObjectId` is `ObjectId`, and `@db.String`, `@db.Bool`, `@db.Double`, `@db.BinData` and `@db.Json` are the same type as the plain field. `DateTime` and `DateTime @db.Date` are both `DateJsDate`: Prisma 6 stores the full instant under `@db.Date`, and `prisma db pull` writes `@db.Date` on every BSON date. `DateTime @db.Timestamp` stores a BSON timestamp, and Prisma 8 has no type that reads one as a DateTime, so `prisma6Schema` refuses it. (`Bson` would give the application a `Timestamp` object where Prisma 6 gives it a `Date`.)

A Prisma 7 PostgreSQL schema read with `prisma7Schema` reads every `@db.*` type Prisma 7 accepts. `@db.Bit`, `@db.Xml`, `@db.Oid` and `@db.Money` are the types of the same names above, and `@db.VarBit` is `Varbit`. `@db.Citext` is `citext.Citext` from the citext pack, so it reads only when `extensions` in `prisma.config.ts` holds `citext` from `@prisma/orm-postgres-contrib/citext/control`; without it, the field is refused with `PSL.PRISMA7_EXTENSION_PACK_MISSING`.

A Prisma 7 PostgreSQL schema read with `prisma7Schema`, or a database Prisma 7 created and `contract infer` reads, gets `TimestampJsDate(3)` for `DateTime`, written `DateTime(storage: timestamp)`, and `TimestampJsDate(p)`, `TimestamptzJsDate(p)`, `DateString`, `TimeString(p)` and `Timetz(p)` for `@db.Timestamp`, `@db.Timestamptz`, `@db.Date`, `@db.Time` and `@db.Timetz`, so a `DateTime` field still reads a JavaScript `Date`. The PostgreSQL cell above is what a new Prisma 8 schema writes for the concept.

## Decimal values

On PostgreSQL, MySQL, MariaDB and MongoDB a bare `Decimal`, and the explicit types `NumericBigNumber` and `Decimal128BigNumber`, read and write a `BigNumber` from [`bignumber.js`](https://www.npmjs.com/package/bignumber.js) 11.1.5, which keeps every digit of the value. `Decimal(as: string)` reads and writes decimal text instead, such as `"12.50"`. On SQLite a `Decimal` is always decimal text.

Import the class from the target's package, which exports the class the codecs check:

| Target | Import `BigNumber` from |
| --- | --- |
| PostgreSQL | `@prisma/orm-postgres/runtime` |
| MySQL | `@prisma/orm-mysql/runtime` |
| MariaDB | `@prisma/orm-mariadb/runtime` |
| MongoDB | `@prisma/orm-mongo/bson` |

A write takes an instance of that class and nothing else: a string, a `number` or a `bigint` is refused with `RUNTIME.ENCODE_FAILED`, with a message that names the package to import from, or `Decimal(as: string)` to write decimal text. So is an instance of a class made by `BigNumber.clone()`, which is not an instance of `BigNumber`. The codec writes the value's `toFixed()`, which prints every digit without an exponent, and reads the text the database or the bson library gives with `new BigNumber(text)`.

What the class does:

- `plus`, `minus` and `times` are exact. `div` rounds the quotient to 20 digits after the point by default, so `new BigNumber(1).div(3)` is `0.33333333333333333333`.
- `BigNumber.config` sets the class's options, such as `DECIMAL_PLACES`, the number of digits `div` keeps, and `ROUNDING_MODE`, for every value of the class the target's package exports, including the values Prisma reads; configuring another installed copy of `bignumber.js` changes nothing Prisma reads. The constructor and `toFixed()`, which the codecs call, do not depend on `DECIMAL_PLACES`, `ROUNDING_MODE` or `EXPONENTIAL_AT`. `RANGE`, the largest exponent a value can have, 1e7 by default, does: `new BigNumber('1e10000001')` is `Infinity`, and `new BigNumber('1e-10000001')` is `0`. Every value PostgreSQL, MySQL, MariaDB or MongoDB stores is within the default range.
- Round with `dp(n, roundingMode)`, which returns a `BigNumber`, or `toFixed(n)`, which returns text with `n` digits after the point. Both round half away from zero by default: `new BigNumber('1.005').dp(2)` is `1.01`. When the MySQL or MariaDB codec refuses a value for having more digits than can be sent for its column, round it with `dp`.
- Compare with `eq`, `lt`, `gt`, `lte`, `gte` and `comparedTo`, which returns `-1`, `0` or `1`. The operators `<` and `>` compare the two values' text from `valueOf()`, not their numbers: `new BigNumber(2) < new BigNumber(10)` is `false`. `===` compares whether two values are the same object. `NaN` is not equal to itself: `new BigNumber(NaN).eq(NaN)` is `false` and `comparedTo` returns `null`, so test it with `isNaN()`.
- It holds `NaN`, `Infinity` and `-Infinity`.
- It keeps no trailing zeros: `new BigNumber('1.50').toFixed()` is `"1.5"`, and `toFixed(2)` is `"1.50"`.
- `toFixed()` with no argument prints every digit without an exponent. `toString()` uses exponent notation for a value of `1e21` or more, or below `1e-6`, in size, under the default `EXPONENTIAL_AT`: `new BigNumber('1e21').toString()` is `"1e+21"`. `JSON.stringify` writes `toJSON()`, the same text as `toString()` except that a negative zero is `"-0"`, so JSON can hold exponent notation; call `toFixed()` where the text must not.
- Make a value from text, `new BigNumber('0.1')`: from a `number` it takes the value of that `number`, so `new BigNumber(0.1 + 0.2)` is `0.30000000000000004`.
- It has `toNumber()`, which rounds to the nearest JavaScript `number`. Prisma never calls it; avoid it where the digits matter.

What each database does with a `BigNumber`:

- **Trailing zeros.** A value read from a column that stores `1.50`, such as a PostgreSQL `numeric(10,2)` or a MySQL `decimal(10,2)`, reads as `1.5`. On MongoDB a `BigNumber` is written without its trailing zeros, so a value written, or read and written back, is stored as `1.5` where it held `1.50`, and a stored negative zero, such as `-0` or `-0.00`, reads as the class's negative zero: `toFixed()` prints `0` and `eq(0)` is `true`, though `isNegative()` is `true`, as it stays in a product; test for zero with `isZero()` before `isNegative()`. Writing it back stores `0`. Queries find the same rows either way: `1.5` and `1.50` are equal on PostgreSQL, MySQL, MariaDB and MongoDB.
- **Defaults on PostgreSQL.** A `Decimal` default with trailing zeros, such as `@default(1.50)`, is written to a new column without them, as `'1.5'` cast to the column's type: a column with a scale, such as `numeric(10,2)`, still stores `1.50`, and a column without one stores `1.5`. `contract infer` prints a database default of `1.50` as `@default(1.5)`. `Decimal(as: string)` keeps the default as written.
- **A value longer than the database holds.** A `BigNumber` with a large exponent is small to make, but its plain text is long: `new BigNumber('1e9999999')` prints a 1 and 9999999 zeros. The codec prints it, and the value is refused where `Decimal(as: string)` refuses the same text: by PostgreSQL, whose `numeric` holds at most 131072 digits before the point and 16383 after it; on MySQL and MariaDB, by the check of what the parameter's cast can send, in the bullet **MySQL and MariaDB**; on MongoDB, by the bson library's check, in the bullet **MongoDB**.
- **PostgreSQL** reads and writes `NaN`, `Infinity` and `-Infinity`, which `numeric` holds. `sum`, `avg`, `min` and `max` of a `BigNumber` column read a `BigNumber`; `avgDecimal` reads decimal text.
- **MySQL and MariaDB.** The codec refuses `NaN` and the infinities, which a `decimal` does not hold. A value with more digits after the point than the column's scale is rounded by the server, as for text. A value with more digits than the parameter's cast can send, more than `s` after the point or `65 − s` before it, as [MySQL and MariaDB](#mysql-and-mariadb) explains, is refused by the codec. `sum`, `min` and `max` read a `BigNumber`, and a `Decimal` has no `avg`.
- **MongoDB** reads and writes `NaN`, `Infinity` and `-Infinity`, which a `Decimal128` holds. The bson library, which writes the value, refuses most values a `Decimal128` cannot hold:
  - one with more than 34 significant digits;
  - one with a magnitude above `9.999999999999999999999999999999999E+6144`;
  - one with a digit at a place below `1E-6176`.

  The check is the bson library's `Decimal128.fromString`, for the `BigNumber` codec and for the explicit type `Decimal128`, which writes decimal text, so the two accept the same values for the same text: a `BigNumber`'s text, with no trailing zeros. The explicit type also refuses text of 7000 characters or more whose value has a shorter text, such as `1.` followed by 6998 zeros. The library refuses text of 7000 characters or more for both codecs; a `BigNumber`'s text has no trailing zeros, so the `BigNumber` codec meets that limit only with a value whose own text is that long. The library rounds a few values of more than 34 significant digits without an error: `0.1000000000000000000000000000000000001` is stored as the `Decimal128` `0.1000000000000000000000000000000000`, which reads back as `0.1`, and `0.5` followed by 6175 zeros and a `1`, which has a digit at a place below `1E-6176`, is stored as `0.5000000000000000000000000000000000`. Prisma keeps the library's behaviour, so do not rely on a refusal to find such a value.
- **MongoDB aggregates.** A query-builder `group` accumulator over a `Decimal` field returns the driver's `Decimal128` at run time, whichever `as` the field has: `acc.sum`, `acc.min`, `acc.max`, `acc.first` and `acc.last` are typed in the field's codec, and `acc.avg` as a `number`, but each value is a `Decimal128`. The MongoDB ORM has no aggregate methods. A sum over a `BigInt` field is a `double` if another program stored one of the values as a `double`, so it is rounded from 2^53 on.
