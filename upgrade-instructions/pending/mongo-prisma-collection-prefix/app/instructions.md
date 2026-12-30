---
changes:
  - id: mongo-prisma-collection-prefix
    summary: |
      On MongoDB, a contract may no longer declare a collection whose name begins with `prisma_`, because those names are Prisma's own. `db init`, `db update`, `db migrate` and `migration plan` refuse it with "takes a name reserved for Prisma's own collections". Rename the collection, before you run `db update` or `db init`.
    detection:
      glob: "**/*.{prisma,ts,mts,cts,json}"
      matches:
        - '@@map\(\s*(?:name:\s*)?"prisma_(?!swap_)'
        - '\bmodel\s+prisma_(?!swap_)'
        - '\bcollection:\s*[''"]prisma_(?!swap_)'
        - '"collection"\s*:\s*(?:"prisma_(?!swap_)|\{[^{}]*"prisma_(?!swap_))'
---

## `mongo-prisma-collection-prefix`

This applies only to a MongoDB project with a model stored in a collection whose name begins with `prisma_`, such as `@@map("prisma_locks")`. Names that begin with `prisma_swap_` are still allowed. The names of Prisma's own collections, `prisma_signatures`, `prisma_config`, `prisma_ledger` and `_prisma_migrations`, were refused before this change already. If a model is stored in one of those, do not follow the steps below: do what the refusal says. To be sure, look at the emitted `contract.json`: `storage.namespaces.unbound.entries.collection` lists every collection, also one whose name comes from a constant.

**Do not run `prisma db update` or `prisma db init` with the new name before the collection is renamed.** Without a copy of the contract the database was signed with, as with `--db <url>` or in CI, they do not see that it is the same collection. They create the new one empty. `db update` also plans to drop the old one with its documents: it asks first, but not in a database whose data protection policy is `data-loss-permitted`.

1. In the contract source, map every model that is stored in the collection to one other name, and run `prisma contract emit`. Keep the names of the models in this step.

   ```prisma
   // Before
   @@map("prisma_locks")

   // After
   @@map("app_locks")
   ```

2. Change the name also in code that does not go through the contract, such as calls of the `mongodb` driver and aggregation stages (`$lookup`, `$out`, `$merge`).
3. For each database, stop the application's writes to the collection until the application with the new name is deployed. A write in between creates the old collection again, and its documents are left behind.
4. Rename the collection in each database:
   - **If the project changes the database with migrations,** run `prisma migration plan --name rename-locks`. The plan has to have the operation `Rename collection prisma_locks to app_locks`, and no drop. If it asks about a loss of data, or has no such rename, for example because the control policy of one of the two collections isn't `managed`, do not agree and do not run it, because the documents would stay behind. Rename the collection by hand first, as below, and ask the user how to go on. Otherwise run the plan with `prisma db migrate`. Keep the earlier migrations: a new database runs them all. (Once a later release of Prisma has a collection of the old name itself, `db migrate` refuses these migrations on a new database, and says how to go around them.)
   - **If it uses `prisma db update`,** run `db.getCollection("prisma_locks").renameCollection("app_locks")` in `mongosh`, unless the validator of `prisma_locks` has the property `_prisma`, which marks a collection of Prisma's own. Documents, indexes and the validator stay as they are. Then run `prisma db update`, which has little or nothing to change and records the new contract.
5. Check that the documents are in `app_locks`, and deploy the application.

`prisma db migrate --to` a contract from before the rename is refused from now on, because that contract still declares the old name.

**A time-series collection** (`timeseries` in the collection's options) is not renamed by Prisma. In place of steps 4 and 5, a person has to move its documents by hand, so ask the user first, and make a backup of the database. In `mongosh`, for each database, with the writes stopped as in step 3:

1. Look at the options of the old collection, `db.getCollectionInfos({ name: "prisma_locks" })[0].options`, and keep them. Create the new collection with the same `timeseries`: `db.createCollection("app_locks", { timeseries: <timeseries> })`. If the contract declares a `collation`, give this, too, because it can't be added later. Leave out `expireAfterSeconds`: the migration in step 4 would stop with `MIGRATION.PRECHECK_FAILED`, and MongoDB could delete old documents during the copy.
2. Copy the documents: `db.getCollection("prisma_locks").find().forEach((document) => db.getCollection("app_locks").insertOne(document))`. If it stops part way, drop `app_locks` and begin again, because a second run would insert the same documents twice.
3. Check that both collections have the same number of documents. Create the indexes that the project needs. Then drop `prisma_locks`.
4. Run `prisma db update`, or `prisma migration plan` and `prisma db migrate`, with the new name in the contract. If `migration plan` refuses, because the contract does not leave the collection to somebody else with `controlPolicy: 'tolerated'`, stop and ask the user. Then deploy the application.
5. If the old collection had `expireAfterSeconds`, set it now: `db.runCommand({ collMod: "app_locks", expireAfterSeconds: <seconds> })`.

**If both collections exist already,** because the application with the new name has written first, or if the models of one collection are to go to several, a rename does not help. The documents then have to be copied, and only the user can say which version of a document counts. Ask the user, and keep the old collection until the copy has been checked.
