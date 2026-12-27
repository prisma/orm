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
      `contract emit` refuses two more MongoDB contracts whose documents MongoDB cannot store: an optional or list value object stored as `_id`, and, in TypeScript, a list of embedded models stored as `_id`.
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
   - **The project has migrations** (a `migrations/app` folder that holds migrations, not only `refs`), whichever language the schema is written in: run `prisma migration plan --name document-shapes`, read the plan, and commit the migration. If `prisma contract emit` wrote a new migration of an extension, first follow "The order of the steps" in `mongo-index-filter-values`. Then run `prisma db migrate`. Do not use `prisma db sign` here: the next `prisma db migrate` would stop with `MIGRATION.SIGNATURE_NOT_IN_GRAPH`.
   - **The contract source is a Prisma 6 schema, and the project has no migrations:** check the documents as described under "Before you sign", then run `prisma db sign`. Do this before you move the schema to Prisma 8's schema language, even if you signed the database before.
   - **The project uses only `prisma db update`:** if an index has a filter, a collection has a default collation, or `prisma contract emit` wrote a new migration of an extension, first follow "The order of the steps" in `mongo-index-filter-values`. The command drops an index that changes before it creates the new one, without asking. Then run it.

   Then run `prisma db verify`, which fails until this is done.
4. **Leave every other database to the way the project deploys.** Do not run these commands on a production or shared database yourself. If "The order of the steps" in `mongo-index-filter-values` applies to the project, finish its checks on every one of these databases before you merge: the deployment replaces the indexes there, and a unique index is lost if two documents repeat a value. Where the pipeline runs `prisma db migrate` or `prisma db update`, the change reaches those databases with the next deployment after it is merged. A project that signs its databases may have no such step: tell the user which databases still need the check of the documents and `prisma db sign`. On each database `prisma db verify` fails until then. Running applications are not affected, because the MongoDB client does not compare signatures.

### Read the plan before you apply it

The plan lists every collection under "What changed", because each one now has its list of documents. That is expected. When nothing else in the schema changed, the migration has no operations, and the command says so. The exception is an index whose filter holds an object such as `{ "$oid": "…" }` or `{ "$date": "…" }`, or, in a TypeScript contract, a value such as `new Date(…)`: the plan drops it and creates it again, because the filter now means the value it names. Follow `mongo-index-filter-values` before you apply such a plan. The same plan also replaces the indexes that `mongo-default-collation` describes, so if a collection has a default collation, begin with "The order of the steps" in `mongo-index-filter-values`.

Other operations in the plan come from a change to the schema that was not noticed when it was made: in a collection whose control policy is not `managed`, or while the project used a Prisma 6 schema. The plan does not always ask about such a change. For a field that got another stored name, it renames the field in the documents of a collection that is `managed`. Check what the documents hold before you apply it or answer a question.

In a collection that is not `managed`, the plan never changes documents, and it does not say that they differ. If a stored name or a type changed there, look at some of its documents, as described under "Before you sign".

A field that a Prisma 6 schema marks `@ignore` is now in the contract too, and the plan leaves its values alone, also when `@ignore` was added after the last migration.

### Before you sign

`prisma db sign` does not look at the documents. If the documents hold a field under another name or type than the schema says, signing and `prisma db verify` still succeed, and the application reads the field as missing or fails to read it. Signing also replaces the saved copy of the contract, which could have shown the difference.

So if a stored name (`@map`) or a type in the schema changed since the database was last signed, or you don't know, look at some documents of each changed collection first. If they don't follow the schema, tell the user which fields differ and let them decide whether to change the documents or the schema. Sign when they agree.

### Branches with a migration of their own

1. Merge the upgrade into the branch. If `contract.json` or `contract.d.ts` conflicts, take either side, because step 3 writes both again. If `migrations/app/refs/db.json` conflicts, keep the branch's side: step 5 moves it.
2. Delete the branch's own migration folder. If its `migration.ts` has code written by hand, keep a copy first.
3. Run `prisma contract emit`.
4. Run `prisma migration plan --from <folder name of the document-shapes migration> --name <name>`, and put the code you kept into the new `migration.ts`. Always give `--from`. Without it the plan starts where the `db` ref points: it stops with `MIGRATION.HASH_NOT_IN_GRAPH` if that is the end of the deleted migration, and goes around the document-shapes migration if that is an older contract. The command ends by advising `prisma db update --advance-ref db`. Do not run that yet: step 5 says when.
5. Bring your development database to the new contract:
   - **It has not run the deleted migration:** run `prisma db migrate`.
   - **It has run it:** `prisma db migrate` stops with `MIGRATION.SIGNATURE_NOT_IN_GRAPH`. Run `prisma db update --dry-run` and read the plan, which normally has no operations. Then run `prisma db update --advance-ref db`. The database keeps its documents, and `prisma db migrate` works again. If the plan drops or removes anything, such as a field, do not run `db update`. (An index that the plan drops and creates again does not count: see "Read the plan before you apply it".) Use a new development database instead: change the connection in the project's configuration, such as `DATABASE_URL`, to a new, empty database, and run `prisma db migrate`. Do not pass the new database with `--db`, because that leaves the `db` ref where it is, and the next `prisma migration plan` stops. Leave the old database as it is until the user has decided what to do with it.

A shared database that has run the deleted migration stops in the same way at its next deployment. Do not change it yourself: tell the user, and follow the advice in the error, which depends on what the database allows.

### Going back

Look at the operations of the upgrade's migration first. Restoring files and signing do not change documents back. If the upgrade renamed a field or changed values, the earlier version of the application does not find them, so tell the user which changes have to be reversed in the documents, and let them decide.

Then restore the project's files and run `prisma db sign` with the earlier release, on each database that has the new contract. If it stops with `MIGRATION.CHANGE_POLICY_FORBIDS`, that database allows only migrations. The person responsible for the database can then run `prisma db sign --force`. It still checks that the database matches the contract, and it keeps the policy. Use `--force` only for going back, not for the upgrade.

## `mongo-document-id-refused`

This applies only when `contract emit` fails with `PSL_MONGO_ID_INVALID`, `CONTRACT.COLLECTION_INVALID` or `CONTRACT.RELATION_INVALID` and the message names `_id`. MongoDB refuses a document without an `_id` or with an array there. If the message is about a variant, follow `mongo-document-id-on-variant`.

- **A value object stored as `_id` is optional or a list.** Make it required and a single value, or give the field another stored name if the documents hold it under one.
- **A list of embedded models is stored as `_id`.** Give the relation the stored name the documents use, in `storageRelations`.
