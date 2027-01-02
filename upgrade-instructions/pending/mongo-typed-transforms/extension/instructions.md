---
changes:
  - id: mongo-typed-transforms
    summary: |
      On MongoDB, a data transform can now use any query of the typed query builder. `dataTransform` and `encodeBsonValues` now refuse a copy of a builder's command, and `dataTransform` refuses an insert whose check expects to find a document.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*@prisma/orm-(?:mongo|target-mongo|family-mongo)/(?:(?:(?:target|family)/)?migration|target|family)["''])[\s\S]*?\b(?:dataTransform|encodeBsonValues)\s*\('
---

## `mongo-typed-transforms`

This applies only to an extension that ships MongoDB migrations, or builds MongoDB operations.

- **A shipped migration.** Leave its files as they are, and do not run its `migration.ts` again. They still apply. The exception is a migration with a typed query that 8.0.1 refused, with `Unknown DML command kind` or `Unknown pipeline stage kind`: no application has applied it, so run its `migration.ts` with this release and ship what it writes. An application may already have a copy of the refused migration, and the repaired one does not replace it. So tell your users to delete `migrations/<your extension's id>/<migration folder>` and run `prisma contract emit`.
- **A new migration with `upsertOne`.** 8.0.1 refuses it. In the extension's `package.json`, raise the peer dependency on `@prisma/orm-target-mongo` to the release you are upgrading to.
- **A `dataTransform` that inserts,** typed or raw. Its check needs `expect: 'notExists'`, and an insert of several documents needs one transform for each, because with one check for all, a run that stopped after the first document would be skipped the next time. With the default it was skipped exactly when the document was missing, and it is now refused with `MIGRATION.INVALID_OPERATION_ENTRY`, if the check has nothing but `match` and `limit` and no `filter` of its own, and for an upsert the upsert's filter. Look at other checks yourself.
- **An operation that holds a copy of a builder's query,** such as `{ ...plan, command: { ...plan.command } }`. It is refused with the same code. 8.0.1 took one in a `check`, if it was a pipeline that it could read. Pass the query as the builder made it.
