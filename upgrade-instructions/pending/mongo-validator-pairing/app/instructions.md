---
changes:
  - id: mongo-validator-pairing
    summary: |
      On MongoDB, renaming a model that shares its collection with another, or swapping two variants, no longer changes the validator in the database. Prisma 8.0.1 compares the order of the validator's branches, so after such a rename with the new release its `db verify` reports `mismatch: <collection>/validator` and exits with 4. Upgrade everything that runs Prisma commands against one database together: every developer, CI and deploys. When one of several models in a collection loses a field, or a model loses a field and a variant in the same change, `db update` without a saved contract also no longer offers to remove the field: it stops while a document that still has the field fits none of the collection's models.
    detection:
      glob: "**/prisma.config.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '@prisma/orm-mongo'
---

## `mongo-validator-pairing`

This matters only when two or more models are stored in one MongoDB collection, or a model has variants. There is nothing to change in your code.

**Upgrade together.** Give every place that runs Prisma commands against the same database the new release at the same time. If a place still on 8.0.1 reports `mismatch: <collection>/validator` after a rename, upgrade it. Don't run `db update` there to repair the mismatch: it only rewrites the validator in another order, and without the saved contract it may refuse the change.

**When Prisma has no saved contract, and one of several models in a collection loses a field, or a model loses a field and a variant in the same change,** `db update` stops with `MIGRATION.PRECHECK_FAILED` while a document that still has the field fits none of the collection's models. If you renamed the field, keep its values: run `prisma db update --rename <Model>.<old field>:<Model>.<new field>`, which says how to save the old contract if Prisma has no copy of it. If the values can go, remove them from the documents of that model. The error gives a command for this only when no other model or variant in the collection has the field, or had it before the change, and it is not inside a value object. If the documents belong to a model you removed, delete them or move them to another collection.
