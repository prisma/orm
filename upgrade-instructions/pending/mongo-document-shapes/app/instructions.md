---
changes:
  - id: mongo-document-shapes
    summary: |
      `contract emit` now lists the documents each MongoDB collection holds, under `documentShapes` in `contract.json`. Every MongoDB contract gets a new storage hash with it. Emit the contract, then bring each database to it: with a migration, with `db update`, or with `db sign` for a project that still uses a Prisma 6 schema. Until then `db verify` fails.
    detection:
      glob: "**/contract.json"
      matches:
        - '"targetFamily"\s*:\s*"mongo"'
  - id: mongo-document-id-refused
    summary: |
      `contract emit` refuses three more MongoDB contracts whose documents MongoDB cannot store: a variant that gives `_id` another type while its base declares none, an optional or list value object stored as `_id`, and, in TypeScript, a list of embedded models stored as `_id`.
    detection:
      glob: "**/*.{prisma,ts,mts,cts,js,mjs,cjs}"
      matches:
        - '["''`]_id["''`]'
        - '\b_id\s*(?::|\s\w)'
---

## `mongo-document-shapes`

A change to a stored field now always changes the storage hash. Before, a field that got another stored name went unnoticed in a collection without a validator, and existing documents read as missing it.

Files that are already in the project stay as they are: do not edit or rewrite old migrations and snapshots. Follow these steps in order.

1. **Upgrade the whole team, and CI, together.** An earlier release refuses the new `contract.json` with `CONTRACT.VALIDATION_FAILED` ("documentShapes must be removed"). It changes nothing when it does.
2. **Run `prisma contract emit`** and commit the result. If it refuses the schema, correct what the message names first, without changing how anything is stored. Make no other change to the schema in this step.
3. **Bring the development database to the new contract,** in the way the project already works:
   - **The project has migrations** (a `migrations/app` folder): run `prisma migration plan --name document-shapes`, commit the migration, and run `prisma db migrate`. When nothing else in the schema changed, the migration has no operations. The command says so, and applying the migration records the new contract in the database.
   - **The project uses only `prisma db update`:** run it.
   - **The contract source is still a Prisma 6 schema:** run `prisma db sign`. Do this before you move the schema to Prisma 8's schema language, even if you signed the database before. The copy of the contract saved with that signature may be older than the schema, and signing replaces it with one that lists the fields.

   Then run `prisma db verify`, which fails until this is done.
4. **Leave every other database to the way the project deploys.** Do not run these commands on a production or shared database yourself. Where the pipeline runs `prisma db migrate` or `prisma db update`, the change reaches those databases with the next deployment after it is merged. A project on a Prisma 6 schema may have no such step: tell the user which databases still need `prisma db sign`. On each database `prisma db verify` fails until then. Running applications are not affected, because the MongoDB client does not compare signatures.

The first plan may ask about a field you changed long ago in a collection whose control policy is not `managed`, or while the project used a Prisma 6 schema. The saved contract it compares with was not updated then. Check what the documents hold before you answer.

If a colleague has a branch with a migration of its own, merge first, then emit the contract and plan that migration again.

To go back, restore the project's files and run `prisma db sign` with the earlier release, on each database that has the new contract.

If `prisma db sign` stops with `MIGRATION.CHANGE_POLICY_FORBIDS`, that database allows only migrations. For this upgrade, and for going back from it, the person responsible for the database can run `prisma db sign --force`. It still checks that the database matches the contract, and it keeps the policy.

## `mongo-document-id-refused`

This applies only when `contract emit` fails with `PSL_MONGO_ID_INVALID`, `CONTRACT.COLLECTION_INVALID` or `CONTRACT.RELATION_INVALID` and the message names `_id`. MongoDB refuses a document without an `_id` or with an array there, and a collection has one type of `_id`.

- **A variant's `_id` is of another type than its base's.** Declare the field on the base and remove it from the variant.
- **A value object stored as `_id` is optional or a list.** Make it required and a single value, or give the field another stored name if the documents hold it under one.
- **A list of embedded models is stored as `_id`.** Give the relation the stored name the documents use, in `storageRelations`.
