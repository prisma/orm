---
changes:
  - id: prisma6-mongo-referential-actions
    summary: |
      `prisma6Schema()` accepts `onDelete` and `onUpdate` in a Prisma 6 MongoDB schema. Prisma 8 does not perform them, so `prisma contract emit` gives the warning `PSL.PRISMA6_MONGO_REFERENTIAL_ACTIONS_NOT_APPLIED`, which lists the relations concerned. The error code `PSL.PRISMA6_MONGO_REFERENTIAL_ACTION_UNSUPPORTED` is gone; `map` on a relation is now refused with `PSL.PRISMA6_MONGO_RELATION_MAP_UNSUPPORTED`, and an action that Prisma 6 does not accept, or one on the side without `fields`, with `PSL_INVALID_ATTRIBUTE_ARGUMENT`.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\bprisma6Schema\s*\('
        - 'PRISMA6_MONGO_REFERENTIAL_ACTION_UNSUPPORTED'
---

## `prisma6-mongo-referential-actions`

This applies only to a project whose contract source is `prisma6Schema()`. A schema that emitted before emits the same contract.

- `prisma contract emit` now warns when the schema has a relation for which the Prisma 6 client acts, also where the schema writes no action. Nothing changed in what Prisma 8 does. For each relation in the list, check the code that already deletes or changes the related document through Prisma 8, and do the action there. The `prisma-8` skill shows how, in `references/queries-mongo.md`.
- If you removed `onDelete` or `onUpdate` from the Prisma 6 schema only to make `contract emit` work, you can put it back. That changes what the Prisma 6 client does, and not the contract.
- Remove code that matches `PSL.PRISMA6_MONGO_REFERENTIAL_ACTION_UNSUPPORTED`, or match `PSL.PRISMA6_MONGO_RELATION_MAP_UNSUPPORTED` if it is about `map`, and `PSL_INVALID_ATTRIBUTE_ARGUMENT` if it is about an action that Prisma 6 refuses too.
