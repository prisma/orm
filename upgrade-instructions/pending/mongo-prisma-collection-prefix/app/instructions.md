---
changes:
  - id: mongo-prisma-collection-prefix
    summary: |
      On MongoDB, a contract may no longer declare a collection whose name begins with `prisma_`, because those names are Prisma's own. `db init`, `db update`, `db migrate` and `migration plan` refuse it with "takes a name reserved for Prisma's own collections". Rename the collection as described, before you run a command that changes the database.
    detection:
      glob: "**/*.{prisma,ts,mts,cts,json}"
      matches:
        - '@@map\(\s*(?:name:\s*)?"prisma_(?!swap_)'
        - '\bmodel\s+prisma_(?!swap_)'
        - '\bcollection:\s*[''"]prisma_(?!swap_)'
        - '"collection"\s*:\s*(?:"prisma_(?!swap_)|\{[^{}]*"prisma_(?!swap_))'
---

## `mongo-prisma-collection-prefix`

This applies only to a MongoDB project with a model stored in a collection whose name begins with `prisma_`, such as `@@map("prisma_locks")`. Names that begin with `prisma_swap_` are still allowed. Prisma's own collections, `prisma_signatures`, `prisma_config`, `prisma_ledger` and `_prisma_migrations`, were refused before this change already: these steps are not for them, so never rename one of those. To be sure, look at the emitted `contract.json`: `storage.namespaces.unbound.entries.collection` lists every collection.

If an extension declares the collection, its author has to publish a version with another name. Don't change anything by hand until then.

In these steps, the model moves from `prisma_locks` to `app_locks`.

1. **Ask the user for every database of the project,** also those of colleagues, staging and production, and make a backup of each. Every one of them needs the steps below. In a database that is forgotten, a later `prisma db update` can drop the collection.
2. **Look at the collection in each database:** `db.getCollectionInfos({ name: "prisma_locks" })` in `mongosh`. If its options contain `timeseries`, stop and ask the user, because these steps don't work for a time-series collection. If its validator has the property `_prisma`, it is Prisma's own: leave it alone in this database.
3. **In the contract source,** map every model that is stored in the collection to one other name, `@@map("app_locks")`, and run `prisma contract emit`. Keep the names of the models. Change the name also in code that doesn't go through the contract, such as calls of the `mongodb` driver and the stages `$lookup`, `$out` and `$merge`. **If the project uses `prisma db update`, don't push this change yet,** and let no pipeline and no colleague run `prisma db update` with it, before step 5 is done in every database that they reach: it can create `app_locks` empty and drop `prisma_locks`.
4. **If the project changes its databases with migrations,** run `prisma migration plan --name rename-locks`. The plan has to rename `prisma_locks` to `app_locks` and drop nothing. If it doesn't, stop and ask the user. Don't rename the collection by hand: a migration that a database hasn't run yet, and that changes documents in `prisma_locks`, would then find none. For each database:
   1. Stop the application, so that nothing writes to `prisma_locks`.
   2. Run `prisma db migrate`. A `--to` has to name the new contract, because the old one is refused.
   3. Deploy the application with the new name.
5. **If it uses `prisma db update`,** do this for each database:
   1. Stop the application, so that nothing writes to `prisma_locks`.
   2. Rename the collection in `mongosh`: `db.getCollection("prisma_locks").renameCollection("app_locks")`. If MongoDB refuses, because `app_locks` exists already, stop and ask the user.
   3. Run `prisma db update --dry-run`. If it lists the drop of a collection, stop and ask the user: `prisma_locks` can be there again, with documents that were written after the rename. The drop of an index whose name contains `prisma_locks` is no reason to stop, because the index is created again under its new name.
   4. Run `prisma db update`, and deploy the application with the new name.
6. **Look once more in each database** when no old version of the application runs any more: `db.getCollection("prisma_locks").countDocuments()` has to be 0. If it isn't, an old version has written there again. Ask the user, before anybody runs `prisma db update`, which would drop these documents.
