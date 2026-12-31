---
changes:
  - id: prisma6-mongo-schema-ids
    summary: |
      `prisma6Schema()` reads more of a Prisma 6 MongoDB schema: an `@id` of any type MongoDB allows as `_id`, `@default(now())` and `@updatedAt` on optional fields, and `Unsupported("...")` fields, as any BSON value. The error code `PSL.PRISMA6_MONGO_ID_NOT_OBJECTID` is now `PSL.PRISMA6_MONGO_ID_INVALID`, and `PSL.PRISMA6_MONGO_OPTIONAL_GENERATED_FIELD_UNSUPPORTED` is gone.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\bprisma6Schema\s*\('
        - 'PRISMA6_MONGO_(?:ID_NOT_OBJECTID|OPTIONAL_GENERATED_FIELD_UNSUPPORTED)'
---

## `prisma6-mongo-schema-ids`

This applies only to a project whose contract source is `prisma6Schema()`. A schema that emitted before emits the same contract, with three exceptions that `prisma contract emit` now refuses:

- **`@updatedAt` on an ObjectId id.** Prisma 6 refuses this too. Remove `@updatedAt`.
- **A relation that has a name on only one side,** such as `posts Post[]` beside `author User @relation("author", ...)`. Prisma 6 refuses this too. Give both sides the same name, or neither.
- **An index on the id alone,** `@@index([id])`. Prisma 6 accepts it, but its `db push` fails on it, so no database has it. Remove it; nothing else changes.

What else to do:

- If code matches `PSL.PRISMA6_MONGO_ID_NOT_OBJECTID`, match `PSL.PRISMA6_MONGO_ID_INVALID` instead. Remove code that matches `PSL.PRISMA6_MONGO_OPTIONAL_GENERATED_FIELD_UNSUPPORTED`; it is no longer reported.
- If you gave a model `@@ignore` only because it has an `Unsupported("...")` field or an id that is not an ObjectId, you can remove `@@ignore`, along with the `@ignore` on the relation fields that point to it. That adds the model to the Prisma 6 client too. Keep `@@ignore` on a model whose id is `Json`: `prisma contract emit` still refuses that id. Keep it, too, on a model whose `Bytes` id holds UUIDs that another program stored: Prisma 8 refuses to read them, as "The contract comes from a Prisma 6 schema" under `mongo-bytes-reads-plain-bytes-only` describes.
- If you removed an `Unsupported("...")` field from the schema to make `prisma contract emit` pass, put it back. Without it, Prisma 8 drops the value when it writes back an embedded document that holds it, and creates documents without it. It is then in every row that is read without `select`, and a `create` must pass it when it is required, so change that code first.
- If you marked the other side of a relation `@ignore` only because the side that holds the key is, and `prisma contract emit` reported `PSL_ORPHANED_BACKRELATION`, you can remove it. The Prisma 6 client has the relation on neither side either way.
- If you made a field required, or removed its `@default(now())` or `@updatedAt`, only because the two were refused together on an optional field, you can undo that.
- If you moved `@@id([field])` to `@id`, or removed `type: BTree` or `ops` from an `@@index`, nothing has to change; both forms are read.

After any of these edits to the schema, run Prisma 6's `db push` if the edit changes the database, such as an index or a collection. Then run `prisma contract emit`, and bring the database to the new contract as step 3 of `mongo-document-shapes` says.
