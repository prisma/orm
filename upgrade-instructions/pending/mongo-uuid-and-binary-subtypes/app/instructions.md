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
      On MongoDB, Prisma's own commands ignore the driver option `promoteBuffers: true`, set on a `MongoClient` you pass in or in the connection URL. Rows of `db.raw`, and of `db.query` after a stage such as `group` or `lookup`, hold the driver's `Binary` where they held a `Buffer`, and so do `Bson` fields.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx,env,env.*}"
      matches:
        - '\bpromoteBuffers\b'
---

## `mongo-bytes-reads-plain-bytes-only`

This applies only to a MongoDB contract with a `Bytes` or `Binary` field. If only Prisma writes the field, it holds subtype 0 and needs nothing.

### Find out what each field holds, before you upgrade

The script [scripts/mongo-uuids.mjs](scripts/mongo-uuids.mjs), beside this file, counts what a field holds, and `count` only reads. Run it against each database, in the folder of the package that has `mongodb` installed. Give the names the documents are stored under, with dots into embedded documents:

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

Run it for every `Bytes` field, and for every field related to it, on both sides. An `include` finds nothing when one side holds plain bytes and the other UUIDs, so related fields change together, or not at all.

A filter for an equal value gives no error either: a `Bytes` field doesn't find a stored UUID, and a `Uuid` field doesn't find plain bytes, so an `upsert` inserts a second document. A filter such as `$ne` can match them, and then reading the document fails.

If the contract comes from `prisma6Schema(...)`, go to "The contract comes from a Prisma 6 schema". Otherwise, what the field and all its related fields hold decides:

- **Only subtype 0,** and no other program writes UUIDs to it: nothing. Stop here.
- **Only subtype 4:** "Only UUIDs of subtype 4".
- **Values that are no UUIDs,** such as a hash, or a subtype other than 0, 3 and 4: "Leave the field as it is".
- **Anything else:** "Rewrite the stored values", or "Leave the field as it is" if the programs that use it can't be stopped.

### Only UUIDs of subtype 4

Declare the fields `Uuid` (`type.Uuid()` in TypeScript) after step 3 of `mongo-document-shapes`, but in the same deployment as the upgrade. Emit the contract, and bring the database to it as that step says. A migration has no operations for these fields.

For a field of a model, `migration plan` writes a migration without operations, and says that it compared the contracts and not stored data. It doesn't warn that stored values may not fit the new type. For a field of a composite type (`valueObject` in TypeScript) it prints the warning `MIGRATION.DOCUMENTS_NOT_REWRITTEN`, but it doesn't check the stored values. The validator can't tell them apart either. So go by `count`, for every one of these fields and against each database. If it shows plain bytes, follow "Rewrite the stored values" before the application reads them. A document that still holds plain bytes makes the read fail with `RUNTIME.DECODE_FAILED`.

If your application writes one of these fields, its old version writes plain bytes. Stop it before you deploy the new one, and run `count` once more in between.

A read now gives lower-case text with hyphens instead of a `Uint8Array`, and a write and a filter take that text: `db.orm.users.where({ deviceId: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11' })`. Change the code that converted the bytes. In the query builder and `db.raw`, pass `new UUID(text)`, with `UUID` from `@prisma/orm-mongo/bson`; text matches nothing there, without an error.

### Rewrite the stored values

The script's `rewrite` turns plain bytes, subtype 3 and text into UUIDs of subtype 4. Ask the user first: it can't be undone, and every program that uses the fields has to be stopped meanwhile.

Prepare all of this while the programs still run:

1. **Compare the UUIDs that `count` prints with ones the user knows**, for example from a log. A wrong one can look valid, so the script can't tell. If any of the fields holds subtype 3, or a plain value that isn't valid, settle the byte order for all of them, as described below.
2. **Prepare a new version of every other program** that writes a UUID of subtype 4 and asks for one in its filters. Don't deploy it yet: it wouldn't find the old values. A Prisma 6 application can't do this, because it writes plain bytes.
3. **Prepare your application:** declare all the fields `Uuid`, emit, change the code as described above, and plan the migration if there is one. A field that was `String` or `Bson` always needs one; [Rewrite stored values as UUIDs](https://github.com/prisma/orm/blob/main/docs/reference/scalar-types.md#rewrite-stored-values-as-uuids) says how to plan it.
4. **Rehearse on a restored copy of a backup.** It shows how long the rewrite takes, and what it refuses.

Then, for each database:

1. **Stop every program** that uses the fields, and then **make a backup**, for example with `mongodump`. The script reads a field twice, so a value written in between may be converted wrongly.
2. **`count` again, `rewrite` each field, and check that `count` shows only UUIDs in all of them.** No migration notices values that nobody rewrote.

   ```bash
   node "$SCRIPT" rewrite users deviceId && node "$SCRIPT" rewrite sessions deviceId
   ```

   The database user needs `readWrite`, and also `dbAdmin`, for the right to bypass document validation. An `_id` is replaced in a transaction, which needs a replica set. If `rewrite` stops halfway, run the same command again; after a hard kill it can first wait a minute or two.
3. **Migrate, deploy, and start the programs in their new versions.**

#### When `rewrite` refuses, or leaves something

It exits with 1 and says why. Values that are no UUID, such as other text, stay as they are without that.

- **It asks for the byte order.** Older drivers stored a UUID as subtype 3, each in its own byte order, and plain bytes may be copies in that order. The sign is subtype 3, or even one plain value without a valid UUID version and variant: in a wrong order, about half can pass by chance. See how the values read in the order of the driver that wrote them, `python` (the usual order), `csharp` or `java`:

  ```bash
  node "$SCRIPT" count users deviceId --byte-order csharp
  ```

  Rewrite with this option only when one driver wrote every value, the UUIDs printed for each subtype match ones the user knows, and all are valid. Use it for every related field too, also one with only plain bytes. If the user isn't sure, leave the field as it is. If the values are UUIDs in the usual order without a standard version, the option is `--byte-order python`.
- **A UUID is stored in two documents,** in different forms, in an `_id` or another unique field. `count` lists these beforehand, and then `rewrite` writes nothing. Only `rewrite` finds them, after it has changed other documents, when both are text in different spellings, such as upper and lower case, or when the unique index is over several fields or has a `partialFilterExpression`. The user has to decide which one to keep, and which one the references belong to.
- **A document can't be copied** to get its new `_id`, because JavaScript can't copy a value in it unchanged, such as a date after the year 275760. It needs another tool.

### Leave the field as it is

This is for values that are no UUIDs, for programs that can't be stopped, and for a byte order that nobody knows. Declare the field `Bson`, emit and migrate. It reads binary data of every subtype as the driver's `Binary`, and writes it back unchanged. Code that used the `Uint8Array` now calls `.value()` on it. Text stays a string.

Deploy a version whose filters ask for every form that `count` shows. It still writes plain bytes, because an old version that is still running finds nothing else:

```ts
import { Binary, UUID } from '@prisma/orm-mongo/bson';
import { MongoFieldFilter } from '@prisma/orm-mongo/query-ast/execution';
import { MongoParamRef } from '@prisma/orm-mongo/value';

const uuid = new UUID('a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11');
const forms = [uuid, uuid.buffer]; // subtype 4, and plain bytes
const user = await db.orm.users
  .where(MongoFieldFilter.in('deviceId', forms.map((form) => new MongoParamRef(form))))
  .first();
```

That is for the usual byte order. What an older driver wrote, and copies of it, are in its own. Ask for those in that order, and write in it too:

```ts
const bytes = Buffer.from(uuid.buffer); // a copy, in the order of C#
for (const [start, end] of [[0, 4], [4, 6], [6, 8]]) bytes.subarray(start, end).reverse();
const forms = [uuid, new Binary(bytes, 3), bytes]; // subtypes 4 and 3, and plain bytes
```

For Java, reverse `[0, 8]` and `[8, 16]`. Without knowing the order, you can't look up a document by the text of its UUID, only by bytes read from a stored value.

If `count` shows text, add it to `forms` in each spelling that the field holds: `uuid.toString()` finds only lower-case text with hyphens.

- **If another program looks for UUIDs,** it doesn't find the documents with plain bytes. Once no old version runs, write the form that it looks for: `uuid`, or `new Binary(bytes, 3)` if it uses the order of an older driver. Before that, make sure that `forms` in your own filters has that form, too.
- **A unique index** takes each form for a value of its own. Look for every form that `count` shows, and the one you write, before you insert.
- **An `include`** finds only documents that hold the same form on both sides. Otherwise load the related documents with a filter like the one above.
- **An `_id`** can't be `Bson`. Read documents with such an `_id` with `db.raw`.

### The contract comes from a Prisma 6 schema

This schema has no `Uuid`, and while Prisma 6 code uses the field, don't declare it `Unsupported("...")` either: Prisma 8 reads that as `Bson`, but it hides the field from the Prisma 6 client. If `count` shows more than subtype 0, leave the field out with `select` until the project moves to a Prisma 8 schema, in reads and in writes that return documents. Without `select`, `updateFirst`, `updateAll`, `upsert` and `deleteFirst` change the database and then throw; `deleteAll` throws before it deletes anything.

```ts
const user = await db.orm.User.where({ id }).select('id', 'name').first();
await db.orm.User.where({ id }).select('id').updateFirst({ name: 'Ada' });
```

`updateAndCount` and `deleteAndCount` need no `select`. An `include` takes none, so load those documents with a query of their own. Read, filter and, if another program looks for a UUID, write the field with `db.raw`, because the ORM writes plain bytes:

```ts
import { UUID } from '@prisma/orm-mongo/bson';

const deviceId = new UUID('a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11');
const plan = db.raw
  .collection('User')
  .aggregate([{ $match: { deviceId: { $in: [deviceId, deviceId.buffer] } } }]) // a UUID or plain bytes
  .build();
const runtime = await db.runtime();
const [found] = await runtime.query(plan).toArray();

const write = db.raw.collection('User').updateOne({ name: 'Ada' }, { $set: { deviceId } });
await runtime.execute(write.build());
```

A model whose `Bytes` `@id` holds UUIDs can't be used through the ORM: a read refuses the id, also in an `include`, and a filter for an equal id finds nothing, so an `upsert` inserts a second document. Keep that model on Prisma 6 until the move, or use `db.raw`.

When the project moves to a Prisma 8 schema, follow the steps above from `count` on.

## `mongo-raw-results-hold-binary`

This applies only when `promoteBuffers: true` is set on the `MongoClient` passed to `mongo({ mongoClient })`, or in the connection URL. In rows of `db.raw`, in rows of `db.query` after a stage such as `group` or `lookup`, and in a `Bson` field, binary data is now the driver's `Binary`: its bytes are `value.value()`, its subtype `value.sub_type`. A `Bytes` field is still a `Uint8Array`, and the application's own use of the client is unchanged.
