---
changes:
  - id: mongo-document-shapes
    summary: |
      `contract emit` now lists the documents each MongoDB collection holds, under `documentShapes` in `contract.json`. Every MongoDB contract gets a new storage hash with it. Emit the contract, then bring each database to it: with a migration, with `db update`, or, for a Prisma 6 schema without migrations, with `db sign`. Until then `db verify` fails.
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

1. **Upgrade the whole team, and CI, together.** An earlier release refuses the new `contract.json` with `CONTRACT.VALIDATION_FAILED` ("documentShapes must be removed"). It changes nothing when it does. A colleague who sees this, or whose `prisma migration status` advises `prisma contract emit`, has to upgrade, and must not emit: the earlier release would write the old `contract.json` again.
2. **Run `prisma contract emit`** and commit the result. If it refuses the schema, follow `mongo-embedded-model-ownership` or `mongo-document-id-refused` first. Keep the way the documents are stored, unless those instructions say to change it. Make no other change to the schema in this step.
3. **Bring the development database to the new contract.** Take the first case that fits:
   - **The project has migrations** (a `migrations/app` folder), whichever language the schema is written in: run `prisma migration plan --name document-shapes`, read the plan, commit the migration, and run `prisma db migrate`. Do not use `prisma db sign` here: the next `prisma db migrate` would stop with `MIGRATION.SIGNATURE_NOT_IN_GRAPH`.
   - **The contract source is a Prisma 6 schema, and the project has no migrations:** check the documents as described under "Before you sign", then run `prisma db sign`. Do this before you move the schema to Prisma 8's schema language, even if you signed the database before.
   - **The project uses only `prisma db update`:** run it.

   Then run `prisma db verify`, which fails until this is done.
4. **Leave every other database to the way the project deploys.** Do not run these commands on a production or shared database yourself. Where the pipeline runs `prisma db migrate` or `prisma db update`, the change reaches those databases with the next deployment after it is merged. A project that signs its databases may have no such step: tell the user which databases still need the check of the documents and `prisma db sign`. On each database `prisma db verify` fails until then. Running applications are not affected, because the MongoDB client does not compare signatures.

### Read the plan before you apply it

The plan lists every collection under "What changed", because each one now has its list of documents. That is expected. When nothing else in the schema changed, the migration has no operations, and the command says so.

Operations in the plan come from a change to the schema that was not noticed when it was made: in a collection whose control policy is not `managed`, or while the project used a Prisma 6 schema. The plan does not always ask about such a change. For a field that got another stored name, it renames the field in the documents. Check what the documents hold before you apply it or answer a question.

A field that a Prisma 6 schema marks `@ignore` is now in the contract too, and the plan leaves its values alone, also when `@ignore` was added after the last migration.

### Before you sign

`prisma db sign` does not look at the documents. If the documents hold a field under another name or type than the schema says, signing and `prisma db verify` still succeed, and the application reads the field as missing or fails to read it. Signing also replaces the saved copy of the contract, which could have shown the difference.

So if a stored name (`@map`) or a type in the schema changed since the database was last signed, or you don't know, look at some documents of each changed collection first. If they don't follow the schema, tell the user which fields differ and let them decide whether to change the documents or the schema. Sign when they agree.

### Branches with a migration of their own

Merge the upgrade into the branch, delete the branch's own migration folder, then run `prisma contract emit` and plan that migration again. If its `migration.ts` has code written by hand, keep a copy and put the code into the new one.

### Going back

Restore the project's files and run `prisma db sign` with the earlier release, on each database that has the new contract. If it stops with `MIGRATION.CHANGE_POLICY_FORBIDS`, that database allows only migrations. The person responsible for the database can then run `prisma db sign --force`. It still checks that the database matches the contract, and it keeps the policy. Use `--force` only for going back, not for the upgrade.

## `mongo-document-id-refused`

This applies only when `contract emit` fails with `PSL_MONGO_ID_INVALID`, `CONTRACT.COLLECTION_INVALID` or `CONTRACT.RELATION_INVALID` and the message names `_id`. MongoDB refuses a document without an `_id` or with an array there, and a collection has one type of `_id`.

- **A variant's `_id` is of another type than its base's.** Declare the field on the base and remove it from the variant.
- **A value object stored as `_id` is optional or a list.** Make it required and a single value, or give the field another stored name if the documents hold it under one.
- **A list of embedded models is stored as `_id`.** Give the relation the stored name the documents use, in `storageRelations`.
