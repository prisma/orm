---
changes:
  - id: prisma6-mongo-generated-defaults
    summary: |
      `prisma6Schema()` reads `@default(uuid())`, `cuid()`, `ulid()` and `nanoid()` in a Prisma 6 MongoDB schema, and the Prisma 8 client generates the value on create. For `cuid()` it generates a version 2 CUID, where Prisma 6 writes version 1.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\bprisma6Schema\s*\('
---

## `prisma6-mongo-generated-defaults`

This applies only to a project whose contract source is `prisma6Schema()`. A schema that emitted before emits the same contract, so nothing has to change.

- If you removed such a default from the schema only because `prisma contract emit` refused it, you can put it back. Then both clients generate the value, and creates may leave the field out. Values the application passes still win.
- Before you put back `cuid()`, check whether the application depends on the form of the ids. A version 1 CUID has 25 characters, starts with `c` and sorts by the time it was created. A version 2 CUID has 24 characters, starts with any letter and has no order. To keep version 1, leave the application code that passes the id.
- If you marked a relation field `@ignore` only because emit reported `PSL_ORPHANED_BACKRELATION` for it, while the field on the other model that holds the key is `@ignore`, you can remove that `@ignore`. The Prisma 6 client has neither field either way.

After any of these edits to the schema, run `prisma contract emit` and `prisma db sign`.
