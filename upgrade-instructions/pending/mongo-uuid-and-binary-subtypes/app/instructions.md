---
changes:
  - id: mongo-bytes-reads-plain-bytes-only
    summary: |
      On MongoDB, a `Bytes` (`Binary`) field refuses to read binary data of any subtype but 0, with `RUNTIME.DECODE_FAILED`. A UUID that another program stored is binary data of subtype 4. Before, it read as 16 bytes and was written back as another value, with no error. The new type `Uuid` reads and writes such a field as text.
    detection:
      glob: "**/*.{prisma,ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\b(?:Bytes|Binary)\b'
  - id: mongo-raw-results-hold-binary
    summary: |
      On MongoDB, Prisma's own commands ignore the driver option `promoteBuffers: true`, set on a `MongoClient` you pass in or in the connection URL. Rows of `db.raw`, and of `db.query` after a stage such as `group` or `lookup`, hold the driver's `Binary` where they held a `Buffer`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx,env,env.*}"
      matches:
        - '\bpromoteBuffers\b'
---

## `mongo-bytes-reads-plain-bytes-only`

This applies only to a MongoDB contract with a `Bytes` or `Binary` field. A field that only Prisma writes holds subtype 0 and needs nothing.

### Find out what each field holds, before you upgrade

The script [scripts/mongo-uuids.mjs](scripts/mongo-uuids.mjs), beside this file, counts what a field holds. Run it for every `Bytes` field, against each database. Run it from the folder of the package that has `mongodb` installed; in a monorepo that is not always the root. Name the database in the URL. Give the names the documents are stored under, with dots into embedded documents; lists are searched. `count` only reads:

```bash
export SCRIPT='<the folder of this file>/scripts/mongo-uuids.mjs'
export DATABASE_URL='mongodb://localhost:27017/app'
node "$SCRIPT" count users deviceId
```

```text
Read 155 documents of users in database app.
users.deviceId holds:
  120 × binary data of subtype 4 (UUID)
  35 × binary data of subtype 0, 16 bytes
Subtype 0 read in the usual byte order: 35 of 35 have a valid UUID version and variant. The first:
  3f2b8c1e-5a77-4d0e-9b61-7c2f0e9a4d13
  …
```

It exits with 1 when no document has a value there, which usually means a wrong name. If every value is subtype 0, stop here: the field needs no change. Otherwise follow the case that fits.

A filter gives no error, before or after the upgrade: a `Bytes` field doesn't find a stored UUID, and a `Uuid` field doesn't find old plain bytes, so an `upsert` inserts a second document. That is why `count` matters even if no read fails.

### Before you run `rewrite`

`rewrite` changes 16-byte values of subtype 0, and text that is a UUID, to UUIDs of subtype 4. Ask the user first, and tell them this:

- **It can't be undone.** Nothing records which values were plain bytes. Make a backup of the collection, for example with `mongodump`, or have the user confirm that there is one.
- **Any 16 bytes are a valid UUID.** If the values are something else, such as a hash, the result is a wrong UUID, without an error. The same happens when they are copies of UUIDs that a C# or Java program stored in its own byte order; see "The field holds subtype 3". The sign of both is any value that `count` finds without a valid UUID version and variant, even one: of random UUIDs in C# order, about half have them by chance. `rewrite` refuses such a field until you name the byte order. If the values really are UUIDs in the usual order, only without a standard version, name `--byte-order python`.
- **Other programs that use the field** have to read a UUID of subtype 4.
- **The database user needs the right to bypass document validation**, which the role `dbAdmin` has and `readWrite` doesn't.

It changes one document at a time. If it stops halfway, no document is half changed; run it again and it does the rest. It exits with 1 when it refused to rewrite, or left a UUID as it was, and says why. Values that are no UUID in an old form, such as other text or bytes of another length, also stay as they are, but they don't change the exit code. So run `count` after each `rewrite`. These it names:

- **A UUID stored in two documents**, in different forms, in an `_id` or another unique field. `count` lists these too, and `rewrite` then writes nothing. Two cases are found only while it rewrites, one document at a time: text in another spelling, such as upper case, and an index with a `partialFilterExpression`. The user has to decide which document to keep, and which one the references belong to. Do that before you rewrite any reference, because afterwards nothing tells the two apart.
- **A document whose `_id` it can't replace**, because a value in it can't be copied by JavaScript unchanged, such as a date after the year 275760 or text that isn't valid UTF-8.

### Every value is a UUID of subtype 4

Only other programs write this field. If your application writes it, follow the next case, because it has written subtype 0.

Declare the field `Uuid` (`type.Uuid()` in TypeScript) in the same change as the upgrade, and emit the contract. No document is rewritten, and `prisma migration plan` finds no changes. For a field inside an embedded document it plans a migration without operations and warns with `MIGRATION.DOCUMENTS_NOT_REWRITTEN`, asking for a `dataTransform`. You don't need one when `count` shows only UUIDs.

The application now gets lower-case text with hyphens where it got a `Uint8Array`. Change the code that turns the bytes into text, or text into bytes. A write and a filter take the text: `db.orm.users.where({ deviceId: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11' })`. The query builder and `db.raw` send values as given, so pass `new UUID(text)` there, with `UUID` from `@prisma/orm-mongo/bson`; text matches nothing, without an error.

Run `count` once more when no old version of the application runs any more.

### The field holds subtypes 0 and 4

Prisma wrote the values of subtype 0. They have to become subtype 4.

A field that is not `_id` can be changed without stopping the application:

1. With the upgrade, declare the field `Bson`, which reads every subtype. Emit and migrate. The application reads the driver's `Binary`, asks for both forms, and still writes plain bytes, because an old version that is still running finds nothing else:

   ```ts
   import { UUID } from '@prisma/orm-mongo/bson';
   import { MongoFieldFilter } from '@prisma/orm-mongo/query-ast/execution';
   import { MongoParamRef } from '@prisma/orm-mongo/value';

   const deviceId = new UUID('a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11');
   await db.orm.users.create({ name: 'Ada', deviceId: deviceId.buffer });
   const user = await db.orm.users
     .where(
       MongoFieldFilter.in('deviceId', [
         new MongoParamRef(deviceId),
         new MongoParamRef(deviceId.buffer),
       ]),
     )
     .first();
   ```

2. When no old version of the application runs any more, deploy one that writes the UUID, `deviceId` in place of `deviceId.buffer`, and still asks for both forms.
3. When only that version runs, rewrite the old values, and check that `count` shows only UUIDs:

   ```bash
   node "$SCRIPT" rewrite users deviceId && node "$SCRIPT" count users deviceId
   ```

4. Declare the field `Uuid` and emit. `prisma db update` refuses this change, so plan it: `prisma migration plan --name device-id-uuid --convert User.deviceId`, with `--from` if the project has no `db` ref. The values are already rewritten, so delete the whole `dataTransform('User.deviceId', …)` call from the new `migration.ts`, run that file with `node`, then run `prisma db migrate`. **The migration doesn't notice plain bytes that nobody rewrote:** its validator accepts any binary data, and the new version then fails to read them. So run step 3 against each database, production included, before you migrate it. Replace the code of steps 1 and 2 with the text.

   For a field inside an embedded document, such as `device.serial`, leave out `--convert`, which is refused there. The plan warns with `MIGRATION.DOCUMENTS_NOT_REWRITTEN` and asks for a `dataTransform`. You don't need one when `count` shows only UUIDs.

An `_id` can't be `Bson`, and it can't be changed in place: `rewrite` replaces the document with a copy that has the new `_id`, in a transaction, which needs a replica set. Do it with the application stopped, before the new version is deployed:

1. Stop every program that writes to the collection or refers to it, a Prisma 6 application included: it would go on writing subtype 0.
2. Rewrite the `_id`, and only if that succeeded, every field that refers to it:

   ```bash
   node "$SCRIPT" rewrite users _id && node "$SCRIPT" rewrite sessions userId
   ```

3. Check with `count` that both hold only UUIDs. Declare those fields `Uuid`, emit, and deploy the new version. There is nothing to migrate.

### The field holds subtype 3, or any other subtype but 0 and 4

Declare the field `Bson`. It reads the driver's `Binary`, with its subtype, and writes it back unchanged.

An `_id` can't be `Bson`, so the ORM can't read a document with such an `_id`. Read it with `db.raw`, or convert it.

Subtype 3 is a UUID as older drivers wrote it, each in its own byte order: `python` (the usual order), `csharp` (the first 4, the next 2 and the next 2 bytes each reversed) or `java` (each half of 8 bytes reversed). If Prisma wrote the field too, its plain bytes are probably copies in that same order. So the script reads both subtypes in the order you name, and `rewrite` refuses a field that holds subtype 3 until you name one:

```bash
node "$SCRIPT" count users _id --byte-order csharp
```

```text
Subtype 0 read in the byte order of csharp: 12 of 12 have a valid UUID version and variant. The first:
  00112233-4455-6677-8899-aabbccddeeff
  …
Subtype 3 read in the byte order of csharp: 480 of 480 have a valid UUID version and variant. The first:
  …
```

Rewrite only when all of this holds:

- **One driver wrote every value,** of subtype 3 and of subtype 0. The script can't tell. Ask the user which programs wrote the field, and in which language.
- **The UUIDs printed for each subtype match ones the user knows,** for example from a log of the application that wrote them.
- **All have a valid version and variant.** Any that doesn't is a sign that the order is wrong, that there was more than one, or that the value is no UUID. About half can pass by chance in a wrong order. Go on only if the user knows that these programs made UUIDs without a standard version.

If one doesn't hold, or the user isn't sure, leave the field `Bson`: a wrong order gives wrong UUIDs without an error.

Then run `rewrite` with the same option for the field and for every field that refers to it, also one that holds only subtype 0, and also when you run it again after a stop. Go on as for subtypes 0 and 4. Everything under "Before you run `rewrite`" holds here too. The program that wrote the old form has to be stopped or set to write subtype 4.

### The contract comes from a Prisma 6 schema

With `prisma6Schema(...)`, the schema can't say `Uuid` or `Bson`. Until the project moves to a Prisma 8 schema, leave the field out with `select`, in reads and in every write that returns documents. Without `select`, `updateFirst`, `updateAll`, `upsert` and `deleteFirst` change the database and then throw; `deleteAll` throws before it deletes anything.

```ts
const user = await db.orm.User.where({ id }).select('id', 'name').first();
await db.orm.User.where({ id }).select('id').updateFirst({ name: 'Ada' });
await db.orm.User.where({ id }).updateAndCount({ name: 'Ada' });
```

`updateAndCount` and `deleteAndCount` return no documents and need no `select`. An `include` reads every field of the related model and takes no `select`, so load those documents with a query of their own. Read and filter the field itself with `db.raw`:

```ts
import { UUID } from '@prisma/orm-mongo/bson';

const plan = db.raw
  .collection('User')
  .aggregate([{ $match: { deviceId: new UUID('a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11') } }])
  .build();
const [found] = await (await db.runtime()).query(plan).toArray();
```

A model whose `Bytes` `@id` holds UUIDs can't be used through the ORM: a read refuses the id, and a filter by id or a relation finds nothing, without an error. Keep that model on Prisma 6 until the move, or use `db.raw` for it.

When the project moves to a Prisma 8 schema, change `Bytes` to `Uuid` there and follow the case above that fits what the field holds.

## `mongo-raw-results-hold-binary`

This applies only when `promoteBuffers: true` is set on the `MongoClient` the application passes to `mongo({ mongoClient })`, or as `?promoteBuffers=true` in the connection URL. In the rows of `db.raw`, and in rows of `db.query` after a stage that builds new documents, such as `group` or `lookup`, binary data is now the driver's `Binary`. Read its bytes with `value.value()`, and its subtype with `value.sub_type`. Rows of other `db.query` pipelines, whose fields are read by their types, and the ORM's results are unchanged, and so is the application's own use of the client.
