---
changes:
  - id: mongo-validator-conditions
    summary: |
      `prisma db migrate` stops at a MongoDB `collMod` or `setValidation` that would remove a condition the collection's validator has beside its `$jsonSchema`. An extension whose own migrations set such a condition and later drop it has to accept that with `removeOtherConditions: true`.
    detection:
      glob: "**/migration.ts"
      matches:
        - '\b(?:collMod|setValidation)\s*\('
---

## `mongo-validator-conditions`

This applies only to an extension that ships MongoDB migrations.

A collection's validator can hold conditions beside `$jsonSchema`, such as an `$expr`. `prisma db migrate` now stops, before it changes anything, at an operation that would remove one that the operation doesn't set to the same value.

- **No migration you ship sets a condition beside `$jsonSchema`.** Nothing to do.
- **One does, and a later one sets the validator without it or with another value.** Applications that have not applied the later migration yet stop there, and they can't change your migration. If no application can have applied the later migration, add `removeOtherConditions: true` to the last argument of its `collMod` or `setValidation`, run its `migration.ts`, ship what it writes, and raise the peer dependency on `@prisma/orm-mongo` (or on `@prisma/orm-target-mongo`) to the release you are upgrading to, because 8.0.1 refuses this option. If applications may have applied it, don't change it. Tell the ones that stop to run the second `mongosh` line of the error, which removes the condition, and to run the command again.

Don't run the `migration.ts` of a shipped migration that calls `collMod` again: it writes another hash once, because the operation's check now covers the whole validator.
