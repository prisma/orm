---
changes:
  - id: mongo-validator-conditions
    summary: |
      `prisma db migrate`, and `prisma db update` for an extension's migrations, stops at a MongoDB `collMod` or `setValidation` that would remove a condition the collection's validator has beside its `$jsonSchema`. An extension whose own migrations set such a condition and later drop it should accept that with `removeConditions`.
    detection:
      glob: "**/migration.ts"
      matches:
        - '\b(?:collMod|setValidation)\s*\('
---

## `mongo-validator-conditions`

This applies only to an extension that ships MongoDB migrations.

A collection's validator can hold conditions beside `$jsonSchema`, such as an `$expr`. `prisma db migrate` now stops at an operation that would remove one the database holds, unless that operation sets it to the same value. `prisma db update` and `prisma db init` apply an extension's migrations too, and stop at them in the same way.

- **No migration you ship sets a condition beside `$jsonSchema`.** Nothing to do.
- **One does, and a later one sets the validator without it or with another value.** A new database, which applies both in one run, goes through. A database that has applied only the earlier migration stops at the later one, and the application can't change your migration. Give the condition, with the value the earlier migration sets, in the last argument of the later `collMod` or `setValidation`, for example `removeConditions: { $expr: { $ne: ['$name', 'root'] } }`. A database that holds another value still stops. Run its `migration.ts`, ship what it writes, and raise the peer dependency on `@prisma/orm-mongo` (or on `@prisma/orm-target-mongo`) to the release you are upgrading to, because 8.0.1 refuses this option. The migration gets another hash and still ends at the same contract, so an application that has applied it needs nothing. Until an application has your new version, its user can run the `mongosh` line of the error that removes the condition, and run the command again.

Don't run the `migration.ts` of any other shipped migration that calls `collMod` again: it writes another hash once, because the operation's check now covers the whole validator.
