---
changes:
  - id: mongo-bytes-reads-plain-bytes-only
    summary: |
      On MongoDB, a `Bytes` (`Binary`) field refuses to read binary data of any subtype but 0, with `RUNTIME.DECODE_FAILED`. A UUID that another program stored is binary data of subtype 4. Before, it read as 16 bytes, was written back as another value and was not found by a filter, with no error. The new type `Uuid` reads and writes such a field as text.
    detection:
      glob: "**/*.{prisma,ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\b(?:Bytes|Binary)\b'
  - id: mongo-raw-results-hold-binary
    summary: |
      On MongoDB, Prisma's own commands ignore the driver option `promoteBuffers: true` of a `MongoClient` you pass in. Results of `db.raw` and `db.query` hold the driver's `Binary` where they held a `Buffer`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '\bpromoteBuffers\b'
---

## `mongo-bytes-reads-plain-bytes-only`

This applies only to a MongoDB contract with a `Bytes` or `Binary` field. A field that only Prisma writes holds subtype 0 and needs nothing.

### Find out what each field holds, before you upgrade

Run [scripts/mongo-uuids.mjs](scripts/mongo-uuids.mjs) in the project, against each database, for every `Bytes` field. It uses the project's `mongodb` package. Give stored names, with dots into embedded documents; lists are searched. `count` only reads:

```bash
DATABASE_URL='mongodb://localhost:27017/app' node mongo-uuids.mjs count users deviceId
```

```text
users.deviceId holds:
  120 × binary data of subtype 4 (UUID)
  35 × binary data of subtype 0, 16 bytes
```

If every value is subtype 0, stop here: the field needs no change. In `mongosh`, this query finds the values of one field that are not a UUID of subtype 4:

```js
db.users.find({
  deviceId: {
    $ne: null,
    $not: {
      $gte: UUID('00000000-0000-0000-0000-000000000000'),
      $lte: UUID('ffffffff-ffff-ffff-ffff-ffffffffffff'),
    },
  },
})
```

Then follow the case that fits the field. Ask the user before you run `rewrite`: it changes stored data, and other programs that use the field must be able to read a UUID of subtype 4. `rewrite` changes one document at a time. If it stops halfway, no document is half changed; run it again and it does the rest. When a field is unique and another document already has the UUID, it leaves the document as it is, lists the UUID and exits with 1: the two documents mean the same UUID, so the user has to say which one to keep.

### Every value is a UUID of subtype 4

Declare the field `Uuid` (`type.Uuid()` in TypeScript) in the same change as the upgrade, then emit the contract and migrate as usual. No document is rewritten.

The application now gets lower-case text with hyphens where it got a `Uint8Array`. Change the code that turns the bytes into text, or text into bytes. A write and a filter take the text: `db.orm.users.where({ deviceId: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11' })`. The query builder and `db.raw` send values as given, so pass `new UUID(text)` there, with `UUID` from `@prisma/orm-mongo/bson`; text matches nothing, without an error.

### The field holds subtypes 0 and 4

Prisma wrote the values of subtype 0. They have to become subtype 4. **First check that they are UUIDs in the usual byte order.** Bytes that your code copied from a value of subtype 3 may be in another order, and `rewrite` would make a wrong UUID of them without an error.

A field that is not `_id` can be changed without stopping the application:

1. With the upgrade, declare the field `Bson`, which reads every subtype. Emit and migrate. The application reads the driver's `Binary`, writes a `UUID`, and asks for both forms:

   ```ts
   import { UUID } from '@prisma/orm-mongo/bson';
   import { MongoFieldFilter } from '@prisma/orm-mongo/query-ast/execution';
   import { MongoParamRef } from '@prisma/orm-mongo/value';

   const deviceId = new UUID('a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11');
   await db.orm.users.create({ name: 'Ada', deviceId });
   const user = await db.orm.users
     .where(
       MongoFieldFilter.in('deviceId', [
         new MongoParamRef(deviceId),
         new MongoParamRef(deviceId.buffer),
       ]),
     )
     .first();
   ```

2. When no old version of the application runs any more, rewrite the old values, and check with `count` that none is left:

   ```bash
   DATABASE_URL='mongodb://localhost:27017/app' node mongo-uuids.mjs rewrite users deviceId
   ```

3. Declare the field `Uuid`, emit and migrate. Replace the code of step 1 with the text.

An `_id` cannot be `Bson`, and it cannot be changed in place: `rewrite` replaces the document with a copy that has the new `_id`, in a transaction, which needs a replica set. Do it with the application stopped, before the new version is deployed:

1. Stop every program that writes to the collection or refers to it, a Prisma 6 application included: it would go on writing subtype 0.
2. Rewrite the `_id`, and then every field that refers to it:

   ```bash
   export DATABASE_URL='mongodb://localhost:27017/app'
   node mongo-uuids.mjs rewrite users _id
   node mongo-uuids.mjs rewrite sessions userId
   ```

3. Declare those fields `Uuid`, emit, migrate, and deploy the new version.

### The field holds subtype 3, or any other subtype but 0 and 4

Declare the field `Bson`. It reads the driver's `Binary`, with its subtype, and writes it back unchanged.

An `_id` cannot be `Bson`, so the ORM cannot read a document with such an `_id`. Subtype 3 is a UUID as older drivers wrote it, each in its own byte order. To convert one, read it with `db.raw`, put the bytes in the usual order of a UUID for the driver that wrote them, and store the document again with a `UUID` as its `_id`, together with every field that refers to it, with the application stopped as above.

### The contract comes from a Prisma 6 schema

With `prisma6Schema(...)`, the schema cannot say `Uuid` or `Bson`. Until the project moves to a Prisma 8 schema, leave the field out with `select`, in reads and in every write that returns documents: `updateFirst`, `updateAll`, `deleteFirst`, `deleteAll` and `upsert`. Without `select` such a write is applied and then throws.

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

If the `_id` is a UUID, no filter or relation finds the document, because both send subtype 0. Keep that model on Prisma 6 until the move, or use `db.raw` for it.

When the project moves to a Prisma 8 schema, change `Bytes` to `Uuid` there and follow the case above that fits what the field holds.

## `mongo-raw-results-hold-binary`

This applies only when the application passes its own `MongoClient` with `promoteBuffers: true` to `mongo({ mongoClient })`. In the results of `db.raw` and of the query builder (`db.query`), binary data is now the driver's `Binary`. Read its bytes with `value.buffer`, and its subtype with `value.sub_type`. The ORM's results and the application's own use of the client are unchanged.
