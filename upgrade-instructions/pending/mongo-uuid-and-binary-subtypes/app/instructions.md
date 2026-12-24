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

The script [scripts/mongo-uuids.mjs](scripts/mongo-uuids.mjs), beside this file, counts what a field holds. `count` only reads. Run it against each database, in the folder of the package that has `mongodb` installed. Name the database in the URL, and give the names the documents are stored under, with dots into embedded documents:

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

Run it for every `Bytes` field, and also for every field that refers to it and every field it refers to. An `include` compares the two sides of a relation, and finds nothing when one holds plain bytes and the other UUIDs. So such fields change together, or not at all.

A filter gives no error either: a `Bytes` field doesn't find a stored UUID, and a `Uuid` field doesn't find plain bytes, so an `upsert` inserts a second document. That is why `count` matters even if no read fails.

What the field and all its related fields hold decides what to do:

- **Only subtype 0:** nothing. Stop here.
- **Only subtype 4:** "Only UUIDs of subtype 4".
- **Anything else:** "Rewrite the stored values", or "Leave the field as it is" if the user can't stop the programs that use it.

### Only UUIDs of subtype 4

Declare the fields `Uuid` (`type.Uuid()` in TypeScript) in the same change as the upgrade, and emit the contract. A field of a model needs no migration: `prisma migration plan` finds no changes. A field inside an embedded document changes the contract's hash, so plan and apply a migration as usual. It has no operations. Ignore its warning `MIGRATION.DOCUMENTS_NOT_REWRITTEN`, which asks for a `dataTransform`.

If your application writes one of these fields, its old version writes plain bytes. Stop it before you deploy the new one, and run `count` once more in between.

A read now gives lower-case text with hyphens instead of a `Uint8Array`, and a write and a filter take that text: `db.orm.users.where({ deviceId: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11' })`. Change the code that converted the bytes. The query builder and `db.raw` send values as given, so pass `new UUID(text)` there, with `UUID` from `@prisma/orm-mongo/bson`; text matches nothing, without an error.

### Rewrite the stored values

The script's `rewrite` turns the old forms of a UUID into subtype 4: plain bytes, subtype 3 and text. Ask the user before you start, and tell them that it can't be undone, and that every program that uses the fields has to be stopped meanwhile.

1. **Change every other program that uses these fields**, so that it writes a UUID of subtype 4 and asks for one in its filters. A Prisma 6 application can't: it writes plain bytes.
2. **Make a backup**, for example with `mongodump`, and **stop every program** that uses the fields. The script reads a field twice, so a value written in between may be converted wrongly.
3. **Compare the UUIDs that `count` prints with ones the user knows**, for example from a log. Any 16 bytes make a UUID, and a wrong one can look valid, so the script can't tell. Then **rewrite each field**, and check that `count` shows only UUIDs in all of them:

   ```bash
   node "$SCRIPT" rewrite users deviceId && node "$SCRIPT" rewrite sessions deviceId
   ```

   The database user needs the right to bypass document validation, which the role `dbAdmin` has and `readWrite` doesn't. An `_id` is replaced in a transaction, which needs a replica set. If `rewrite` stops halfway, run the same command again. After a hard kill it can wait a minute or two, until MongoDB ends the old transaction.
4. **Declare all of them `Uuid`**, and change the code, migrate and deploy as described above. A field that was `String` or `Bson` always needs a migration; [Rewrite stored values as UUIDs](https://github.com/prisma/orm/blob/main/docs/reference/scalar-types.md#rewrite-stored-values-as-uuids) says how to plan it.
5. **Start the programs again.**

Do steps 2 to 4 for each database. No migration notices values that nobody rewrote.

#### When `rewrite` refuses, or leaves something

It exits with 1 and says why. Values that are no UUID, such as other text or bytes of another length, stay as they are without that; `count` shows them.

- **It asks for the byte order.** Older drivers stored a UUID as subtype 3, each in its own byte order, and plain bytes may be copies in that order. The sign is subtype 3, or any plain value without a valid UUID version and variant. Even one counts, because in a wrong order about half can pass by chance. Find out which driver wrote the values, and see how they read in its order: `python` (the usual order), `csharp` or `java`.

  ```bash
  node "$SCRIPT" count users deviceId --byte-order csharp
  ```

  Rewrite with the same option only when one driver wrote every value, the UUIDs printed for each subtype match ones the user knows, and all of them are valid. Use it for every related field too, also one that holds only plain bytes. If the user isn't sure, leave the field as it is: a wrong order gives wrong UUIDs, without an error. If the values are UUIDs in the usual order without a standard version, the option is `--byte-order python`. If they are no UUIDs, such as a hash, don't rewrite them.
- **A UUID is stored in two documents,** in different forms, in an `_id` or another unique field. `count` lists these beforehand, and then `rewrite` writes nothing. With a unique index over several fields, or one with a `partialFilterExpression`, only `rewrite` finds them, after it has changed other documents. The user has to decide which one to keep, and which one the references belong to, before you rewrite the next field.
- **A document can't be copied** to get its new `_id`, because it holds a value that JavaScript can't copy unchanged, such as a date after the year 275760. It needs another tool.

### Leave the field as it is

If the programs can't be stopped, or nobody knows the byte order, declare the field `Bson`, emit and migrate. It reads every subtype as the driver's `Binary`, and writes it back unchanged. Go on writing new values in the form that is written today, and ask for every form that `count` shows:

```ts
import { UUID } from '@prisma/orm-mongo/bson';
import { MongoFieldFilter } from '@prisma/orm-mongo/query-ast/execution';
import { MongoParamRef } from '@prisma/orm-mongo/value';

const deviceId = new UUID('a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11');
const user = await db.orm.users
  .where(
    MongoFieldFilter.in('deviceId', [
      new MongoParamRef(deviceId),
      new MongoParamRef(deviceId.buffer), // plain bytes
    ]),
  )
  .first();
```

An `_id` can't be `Bson`. Read documents with such an `_id` with `db.raw`.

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

const deviceId = new UUID('a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11');
const plan = db.raw
  .collection('User')
  .aggregate([{ $match: { deviceId: { $in: [deviceId, deviceId.buffer] } } }]) // a UUID or plain bytes
  .build();
const [found] = await (await db.runtime()).query(plan).toArray();
```

A model whose `Bytes` `@id` holds UUIDs can't be used through the ORM: a read refuses the id, and a filter by id or a relation finds nothing, without an error. Keep that model on Prisma 6 until the move, or use `db.raw` for it.

When the project moves to a Prisma 8 schema, follow the steps above from `count` on.

## `mongo-raw-results-hold-binary`

This applies only when `promoteBuffers: true` is set on the `MongoClient` the application passes to `mongo({ mongoClient })`, or as `?promoteBuffers=true` in the connection URL. In the rows of `db.raw`, and in rows of `db.query` after a stage that builds new documents, such as `group` or `lookup`, binary data is now the driver's `Binary`. Read its bytes with `value.value()`, and its subtype with `value.sub_type`. Rows of other `db.query` pipelines, whose fields are read by their types, and the ORM's results are unchanged, and so is the application's own use of the client.
