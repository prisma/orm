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

This applies only to a project whose contract source is `prisma6Schema()`. A schema that emitted before emits the same contract, so nothing has to change.

- If code matches `PSL.PRISMA6_MONGO_ID_NOT_OBJECTID`, match `PSL.PRISMA6_MONGO_ID_INVALID` instead. Remove code that matches `PSL.PRISMA6_MONGO_OPTIONAL_GENERATED_FIELD_UNSUPPORTED`; it is no longer reported.
- If you gave a model `@@ignore` only because it has an `Unsupported("...")` field or an id that is not an ObjectId, you can remove `@@ignore`, along with the `@ignore` on the relation fields that point to it. That adds the model to the Prisma 6 client too. Then run `prisma contract emit` and `prisma db sign`.
