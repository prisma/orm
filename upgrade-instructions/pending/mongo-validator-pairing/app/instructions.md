---
changes:
  - id: mongo-validator-pairing
    summary: |
      On MongoDB, renaming a model that shares its collection with another, or swapping two variants, no longer changes the validator in the database. Prisma 8.0.1 compares the order of the validator's branches, so after such a rename with the new release its `db verify` reports `mismatch: <collection>/validator` and exits with 4. Upgrade everything that runs Prisma commands against one database together: every developer, CI and deploys. When one of several models in a collection loses a field, or a model loses a field and a variant in the same change, `db update` without a saved contract also no longer offers to remove the field: it stops while a document that still has the field fits none of the collection's models, or leaves the values in place when the new contract has no validator for the collection.
    detection:
      glob: "**/prisma.config.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '@prisma/orm-mongo'
---

## `mongo-validator-pairing`

This matters only when two or more models are stored in one MongoDB collection, or a model has variants. There is nothing to change in your code.

**Upgrade together.** Give every place that runs Prisma commands against the same database the new release at the same time. If a place still on 8.0.1 reports `mismatch: <collection>/validator` after a rename, upgrade it. Don't run `db update` there to repair the mismatch: it only rewrites the validator in another order, and without the saved contract it may refuse the change.

**When Prisma has no saved contract, and one of several models in a collection loses a field, or a model loses a field and a variant in the same change,** `db update` stops with `MIGRATION.PRECHECK_FAILED` while a document that still has the field fits none of the collection's models. When the new contract has no validator for the collection, nothing checks the documents: the update applies, and the values stay in them. What to do depends on the documents:

- **You renamed the field.** Keep its values: run `prisma db update --rename <Model>.<old field>:<Model>.<new field>` in place of the plain `db update`. If Prisma has no copy of the old contract, the command says how to save it. If the update has already applied, because there is no validator, `--rename` no longer finds the old field: use `$rename` in the documents of the model whose field it was that have no field of the new name.
- **Nobody needs the values.** Remove the field, but only from the documents of the model that lost it. A document of another model may need a field of that name, and so may one of a model that you renamed.

The update never deletes these values itself.
