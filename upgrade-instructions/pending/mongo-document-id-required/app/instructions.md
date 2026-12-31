---
changes:
  - id: mongo-document-id-required
    summary: |
      In the MongoDB ORM client, `create`, `createAll`, `createAndCount` and the `create` half of `upsert` require the field stored as `_id`, unless it is an `ObjectId` or the contract generates it. Without it the call no longer compiles, and throws `ORM.FIELD_REQUIRED` at run time before anything is sent. A create without it used to store the document with an ObjectId as its `_id`, whatever type the contract declares.
    detection:
      glob: "**/*.{prisma,ts,mts,cts}"
      matches:
        - '(?:^|\n)[ \t]*_id[ \t]+(?!ObjectId\b)\w'
        - '(?:^|\n)[ \t]*\w+[ \t]+(?!ObjectId\b)\w[^\n]*@map\("_id"\)'
        - '\b_id[''"]?\s*:\s*field\.(?!scalar\(\s*type\.ObjectId\b)'
        - '\bfield\.(?!scalar\(\s*type\.ObjectId\b)(?:(?!\bfield\.)[\s\S])*?\.mongo\(\s*\{\s*field:\s*[''"]_id[''"]'
  - id: mongo-document-id-on-variant
    summary: |
      `prisma contract emit` and `defineContract` refuse a MongoDB variant that declares the field stored as `_id` when its base model declares none: `PSL_MONGO_ID_INVALID` in a Prisma schema, `CONTRACT.COLLECTION_INVALID` with `reason: 'document-id-on-variant'` in TypeScript. Declare the id on the base model and leave it out of the variants. A variant that repeats its base's id field, without `@onCreate`, is still accepted.
    detection:
      glob: "**/*.{prisma,ts,mts,cts}"
      matches:
        - '\bmodel\s+\w+\s*\{(?=[^}]*@@base\s*\()(?=[^}]*(?:@map\("_id"\)|\n[ \t]*_id[ \t]))'
        - '\bmodel\((?=(?:(?!\bmodel\()[\s\S])*?\bbase:)(?=(?:(?!\bmodel\()[\s\S])*?\b_id\b)'
  - id: mongo-document-id-on-update
    summary: |
      `prisma contract emit` and `defineContract` refuse a MongoDB field stored as `_id` that generates a value on update, by `@onUpdate(...)` or a type such as `temporal.UpdatedAt`: `PSL_MONGO_ID_INVALID` in a Prisma schema, `CONTRACT.DEFAULT_INVALID` with `reason: 'document-id-on-update'` in TypeScript. Every update through the ORM client already failed with `ORM.FIELD_IMMUTABLE` on such a model.
    detection:
      glob: "**/*.{prisma,ts,mts,cts}"
      matches:
        - '(?:^|\n)[ \t]*(?:_id[ \t]|(?=[^\n]*@map\("_id"\)))[^\n]*(?:@onUpdate\(|temporal\.UpdatedAt\b)'
        - '\b_id[''"]?\s*:\s*field\.(?:(?!\bfield\.)[\s\S])*?(?:\.onUpdate\(|temporal\.UpdatedAt\b)'
        - '\bfield\.(?=(?:(?!\bfield\.)[\s\S])*?(?:\.onUpdate\(|temporal\.UpdatedAt\b))(?=(?:(?!\bfield\.)[\s\S])*?\bfield:\s*[''"]_id[''"])'
---

## `mongo-document-id-required`

This applies only to a MongoDB model whose field stored as `_id` is not an `ObjectId`, such as `id String @id @map("_id")`. Type-check the project. Each create that leaves the id out stops compiling:

```ts
// Before: stored { _id: ObjectId(...), name: 'Netherlands' }
await db.orm.countries.create({ name: 'Netherlands' });

// After
await db.orm.countries.create({ id: 'nl', name: 'Netherlands' });
```

- Give the id the value the application means it to have. Do the same in code TypeScript does not check, which now gets `ORM.FIELD_REQUIRED`.
- In an upsert, give the id in `create` too, also when the filter names it: `where({ id: 'nl' }).upsert({ create: { id: 'nl', name }, update: { name } })`. The two must be equal: MongoDB refuses an upsert whose `create` gives another id than the filter.
- An id the contract generates, such as `id DateTime @id @map("_id") @onCreate(now())`, can still be left out. `now()` gives every document of one `createAll` or `createAndCount` the same id, so give the ids there.
- Change the type of the id to `ObjectId` only when the ids were meant to be ObjectIds and every stored `_id` is one. Then emit the contract again and bring the database to it as step 3 of `mongo-document-shapes` says.

### Documents already stored without their id

They have an ObjectId as `_id`, which the contract does not describe: an id typed `string` reads back as an `ObjectId` object, and a query by the id you expect finds nothing. Skip this for a collection whose validator Prisma manages, because that validator refused such documents. An upsert whose filter was an equality on the id, `where({ id })`, stored the right id.

Find them in each such collection with `db.countries.find({ _id: { $type: 'objectId' } })` in `mongosh`. MongoDB cannot change the `_id` of a document, so each has to be replaced by a copy with the right `_id`.

1. **Get the right ids.** Usually the document does not hold its id. Ask the user for it, or take it from the system the data came from. Do not make one up, and do not take it from another field unless the user confirms that the field holds it.
2. **Find the fields that refer to these documents.** Such a field may be declared without a relation, so look for every field that holds an id of this model. It can hold the old id as an ObjectId or as its 24-character text. Note which of them hold a list of ids, such as `countryIds String[]`: they need another update than a field with a single id, whose `$set` would replace the whole list with the one new id, without an error.
3. **Replace each document in one transaction**, which reads it, deletes it, inserts the copy and corrects the references. Delete before you insert: while the old document exists, a unique index on another field, such as `email`, refuses the copy. Make every read and write through the session's database, because one through `db` is not part of the transaction. Here `cities.countryId` holds one id and `trips.countryIds` a list:

```js
const session = db.getMongo().startSession();
session.withTransaction(() => {
  const tx = session.getDatabase(db.getName());
  const { _id, ...fields } = tx.countries.findOneAndDelete({ _id: oldId });
  tx.countries.insertOne({ _id: 'nl', ...fields });
  const old = { $in: [oldId, oldId.toHexString()] };
  tx.cities.updateMany({ countryId: old }, { $set: { countryId: 'nl' } });
  tx.trips.updateMany({ countryIds: 'nl' }, { $pull: { countryIds: old } });
  tx.trips.updateMany(
    { countryIds: old },
    { $set: { 'countryIds.$[ref]': 'nl' } },
    { arrayFilters: [{ ref: old }] },
  );
});
```

The `$pull` keeps a list that already holds the new id from holding it twice.

For a reference inside an embedded document, write its path, such as `'address.countryId'`, in both the filter and the `$set`. Inside a list of embedded documents, filter on `'stops.countryId'`, set `'stops.$[stop].countryId'`, and pass `arrayFilters: [{ 'stop.countryId': old }]`.

If another document already has the right id, the insert fails with `E11000` and nothing changes. Ask the user which of the two is right.

A server that is not a replica set has no transactions. There, stop the application's writes and save the documents to a file or another collection first.

## `mongo-document-id-on-variant`

This applies to a variant (`@@base(...)`, or `base:` in TypeScript) with a field stored as `_id`, when its base model has no such field. Emit the contract: each one is reported at the field. All variants share the base's collection and the one `_id` of its documents, so move the field to the base:

```prisma
// Before
model Shape {
  kind String
  @@discriminator(kind)
}

model Circle {
  id     Int @id @map("_id")
  radius Int
  @@base(Shape, "circle")
}

// After
model Shape {
  id   Int    @id @map("_id")
  kind String
  @@discriminator(kind)
}

model Circle {
  radius Int
  @@base(Shape, "circle")
}
```

- Emit the contract again and bring the database to it as step 3 of `mongo-document-shapes` says, because the collection's validator changes.
- First repair the documents that were stored under an ObjectId by mistake, as [Documents already stored without their id](#documents-already-stored-without-their-id) describes. Until then a collection of `Int` ids, for example, can hold an ObjectId too, and no type seems to fit.
- When the variants declare ids of different types, or some declare none, the base has to have one type that fits every stored `_id`. If there is none, give a variant a model and a collection of its own, and move its documents there. Ask the user before you move data.

## `mongo-document-id-on-update`

This applies to a field stored as `_id` with `@onUpdate(...)`, or typed `temporal.UpdatedAt` or by a type alias of your own that sets `@onUpdate(...)`. MongoDB refuses to change an `_id`, so every update failed. Keep the generated value on create only:

```prisma
// Before
id DateTime @id @map("_id") @onCreate(now()) @onUpdate(now())

// After
id DateTime @id @map("_id") @onCreate(now())
```

Then emit the contract again.

To record the time of the last update, add a field of its own, such as `updatedAt temporal.UpdatedAt`, as a separate change. Emit the contract with the new field, plan the migration with `migration plan --backfill <Model>.updatedAt`, and replace the placeholder it writes with a whole update, such as `[{ $set: { updatedAt: '$_id' } }]` when the id holds the time of creation. Without `--backfill`, existing documents get the date 1970-01-01. *Type changes and new required fields* in `references/migrations.md` of the `prisma-8` skill says how.
