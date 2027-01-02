---
changes:
  - id: prisma6-mongo-composite-index-path
    summary: |
      `prisma6Schema()` reads an index on a field inside a composite type, such as `@@index([address.city])`. The error code `PSL.PRISMA6_MONGO_COMPOSITE_INDEX_PATH_UNSUPPORTED` is gone.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\bprisma6Schema\s*\('
        - 'PRISMA6_MONGO_COMPOSITE_INDEX_PATH_UNSUPPORTED'
---

## `prisma6-mongo-composite-index-path`

This applies only to a project whose contract source is `prisma6Schema()`.

- If you removed an index on a field inside a composite type from the schema to make `prisma contract emit` pass, put it back exactly as it was, so that the schema describes the index the database has.
- Remove code that matches `PSL.PRISMA6_MONGO_COMPOSITE_INDEX_PATH_UNSUPPORTED`; it is no longer reported.

Then run `prisma contract emit` and `prisma db sign`.
