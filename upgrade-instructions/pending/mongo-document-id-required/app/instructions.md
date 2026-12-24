---
changes:
  - id: mongo-document-id-required
    summary: |
      In the MongoDB ORM client, `create`, `createAll`, `createAndCount` and the `create` half of `upsert` require the field stored as `_id`, unless it is an `ObjectId` or the contract generates it. Without it the call no longer compiles, and throws `ORM.FIELD_REQUIRED` at run time before anything is sent. It used to store the document with an ObjectId as its `_id`, whatever type the contract declares.
    detection:
      glob: "**/*.{prisma,ts,mts,cts}"
      matches:
        - '(?:^|\n)[ \t]*_id[ \t]+(?!ObjectId\b)\w'
        - '(?:^|\n)[ \t]*\w+[ \t]+(?!ObjectId\b)\w[^\n]*@map\("_id"\)'
        - '\b_id[''"]?\s*:\s*field\.(?!scalar\(\s*type\.ObjectId\b)'
        - '\bfield\.(?!scalar\(\s*type\.ObjectId\b)(?:(?!\bfield\.)[\s\S])*?\.mongo\(\s*\{\s*field:\s*[''"]_id[''"]'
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
- If the ids were meant to be ObjectIds, declare the field `ObjectId` instead, emit the contract again and migrate the database.
- An id the contract generates, such as `id DateTime @id @map("_id") @onCreate(now())`, can still be left out. `now()` gives every document of one `createAll` or `createAndCount` the same id, so give the ids there.

Documents already stored without their id have an ObjectId as `_id`, which the contract does not describe. Find them in each such collection with `db.countries.find({ _id: { $type: 'objectId' } })` in `mongosh`. MongoDB cannot change the `_id` of a document, so each has to be replaced by a copy with the right `_id`:

- Delete the old document and insert the copy in one transaction, in that order: while the old document exists, a unique index on another field, such as `email`, refuses the copy. In `mongosh`, start a session with `const session = db.getMongo().startSession()`, and make every write inside `session.withTransaction(() => { ... })` through `session.getDatabase(db.getName())`; a write through `db` is not part of the transaction. A server that is not a replica set has no transactions; there, save the documents to a file or another collection first.
- In the same transaction, update the fields in other collections that hold the old `_id`, which would otherwise point at no document.

A collection whose validator Prisma manages refused these documents, so it has none.
