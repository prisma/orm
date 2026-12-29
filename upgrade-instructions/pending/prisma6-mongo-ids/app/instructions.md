---
changes:
  - id: prisma6-mongo-schema-ids
    summary: |
      `prisma6Schema()` reads more of a Prisma 6 MongoDB schema: an `@id` of a type other than ObjectId, except `Json` and, for now, `Bytes`, `@default(now())` and `@updatedAt` on optional fields, and `Unsupported("...")` fields, as any BSON value. The error code `PSL.PRISMA6_MONGO_ID_NOT_OBJECTID` is now `PSL.PRISMA6_MONGO_ID_INVALID`, and `PSL.PRISMA6_MONGO_OPTIONAL_GENERATED_FIELD_UNSUPPORTED` is gone.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\bprisma6Schema\s*\('
        - 'PRISMA6_MONGO_(?:ID_NOT_OBJECTID|OPTIONAL_GENERATED_FIELD_UNSUPPORTED)'
---

## `prisma6-mongo-schema-ids`

This applies only to a project whose contract source is `prisma6Schema()`. A schema that emitted before emits the same contract, except one with `@updatedAt` on an ObjectId id. Prisma 6 refuses that schema, and `prisma contract emit` now does too: remove `@updatedAt`.

- If code matches `PSL.PRISMA6_MONGO_ID_NOT_OBJECTID`, match `PSL.PRISMA6_MONGO_ID_INVALID` instead. Remove code that matches `PSL.PRISMA6_MONGO_OPTIONAL_GENERATED_FIELD_UNSUPPORTED`; it is no longer reported.
- If you gave a model `@@ignore` only because it has an `Unsupported("...")` field or an id that is not an ObjectId, you can remove `@@ignore`, along with the `@ignore` on the relation fields that point to it. That adds the model to the Prisma 6 client too. Keep `@@ignore` on a model whose id is `Json`, or `Bytes` without `@db.ObjectId`: `prisma contract emit` still refuses those ids.
- If you removed an `Unsupported("...")` field from the schema to make `prisma contract emit` pass, put it back. Without it, Prisma 8 drops the value when it writes back an embedded document that holds it, and creates documents without it.
- If you made a field required, or removed its `@default(now())` or `@updatedAt`, only because the two were refused together on an optional field, you can undo that.
- If you moved `@@id([field])` to `@id`, or removed `type: BTree` or `ops` from an `@@index`, nothing has to change; both forms are read.

After any of these edits to the schema, run `prisma contract emit` and `prisma db sign`.
