---
changes:
  - id: mongo-prisma-collection-prefix
    summary: |
      On MongoDB, a contract may no longer declare a collection whose name begins with `prisma_`, because those names are Prisma's own. `db init`, `db update`, `db migrate` and `migration plan` refuse it with "takes a name reserved for Prisma's own collections", and `db verify` and `db sign` report the collection as missing. Rename the collection.
    detection:
      glob: "**/*.{prisma,ts,mts,cts,json}"
      matches:
        - '@@map\(\s*(?:name:\s*)?"prisma_(?!swap_)'
        - '\bmodel\s+prisma_(?!swap_)'
        - '\bcollection:\s*[''"]prisma_(?!swap_)'
        - '"collection"\s*:\s*(?:"prisma_(?!swap_)|\{[^{}]*"prisma_(?!swap_))'
---

## `mongo-prisma-collection-prefix`

This applies only to a MongoDB project with a model stored in a collection whose name begins with `prisma_`, such as `@@map("prisma_locks")`. Names that begin with `prisma_swap_` are still allowed. The names of Prisma's own collections, `prisma_signatures`, `prisma_config`, `prisma_ledger` and `_prisma_migrations`, were refused before this change already. If a model is stored in one of those, do not follow the steps below and do not rename the collection by hand: do what the refusal says. To be sure, look at the emitted `contract.json`: `storage.namespaces.unbound.entries.collection` lists every collection, also one whose name comes from a constant.

`prisma db verify` and `prisma db sign` don't name the reason for such a contract. They say `missing: prisma_locks`, although the collection is there with its documents. Do not create it, and do not look for lost documents.

Rename the collection in every database, with its documents. The way depends on how the project changes its databases. First, in the contract source, map the model to another name, and run `prisma contract emit`:

```prisma
// Before
@@map("prisma_locks")

// After
@@map("app_locks")
```

Change the name also in code that does not go through the contract, such as calls of the `mongodb` driver and aggregation stages (`$lookup`, `$out`, `$merge`). Keep the name of the model in this step. Rename the model later, if you want to.

For each database, stop the application's writes to the collection until the application with the new contract is deployed. A write in between creates the old collection again, and its documents are left behind.

**With migrations** (`db migrate`): run `prisma migration plan --name rename-locks`. The plan has one operation, `Rename collection prisma_locks to app_locks`. Apply it to each database with `prisma db migrate`. The documents and indexes move with the collection. Keep the earlier migrations: a new database runs them all. `prisma db migrate --to` a contract from before the rename is refused from now on, because that contract still declares the old name.

**With `db update`:** rename the collection by hand before you run it, unless two models that were stored in it now have different collections (see the end). For each database:

1. In `mongosh`, run `db.getCollection("prisma_locks").renameCollection("app_locks")`. Documents, indexes and the validator stay as they are.
2. Run `prisma db update`. It has nothing to change and records the new contract.

Do this in the order given. `db update` does not read a collection whose name begins with `prisma_`. If you run it first, it refuses with `Cannot rename collection "prisma_locks" to "app_locks"` only when it can tell that documents would stay behind. When it can't, as after an update with `--db <url>` or in CI, it creates `app_locks` empty and only warns, `MIGRATION.COLLECTION_NOT_READ`, once. If `app_locks` exists already, because the new application was deployed first, it may say nothing at all. Do not create `app_locks` yourself before step 1 either: the rename then fails.

**Do not run `prisma db init`** on a database that has the old collection. It never notices that the documents are yours. It creates the new collection empty and gives the same warning, or says nothing when that collection exists already.

If `app_locks` exists already and documents are still in `prisma_locks`, copy them, with the application's writes stopped:

1. Look for documents that are in both: `db.getCollection("prisma_locks").aggregate([{ $lookup: { from: "app_locks", localField: "_id", foreignField: "_id", as: "other" } }, { $match: { "other.0": { $exists: true } } }])`. If it finds any, ask the user which version of each to keep, and write down the `_id` of those whose old version is to be kept.
2. Put those old versions into `app_locks`, and only those: `db.getCollection("prisma_locks").aggregate([{ $match: { _id: { $in: [ /* their _id values */ ] } } }, { $merge: { into: "app_locks", whenMatched: "replace" } }])`. Skip this step when there are none.
3. Copy the documents that are only in `prisma_locks`: `db.getCollection("prisma_locks").aggregate([{ $merge: { into: "app_locks", whenMatched: "keepExisting" } }])`. It leaves every document that is in `app_locks` as it is, and can be run again. If it stops because of a unique index or the validator, ask the user what to do with that document.
4. Check that `app_locks` has every document, and that each one from step 2 has its old version. Only then drop `prisma_locks`.

**If two models were stored in `prisma_locks` and now have different collections,** a rename moves the documents of both into one of them. Don't rename then; `db update` refuses and says so when it can tell. The same holds when the models of two such collections, such as `prisma_locks` and `prisma_logs`, are now stored in one, or those of such a collection and an ordinary one: only one of the two could be renamed. Copy the documents instead, with the application's writes stopped. Below, an old collection is one that no model is stored in any more, such as `prisma_locks`. A collection that a model is still stored in is a new collection, also when it existed before: the documents of that model stay where they are, and the collection is never dropped.

1. If a new collection does not exist yet and the contract declares options for it that cannot be added later, such as `collation` or `capped`, create it with them first: `db.createCollection("<new collection>", { collation: { … } })`. A copy creates it without options, and the next `db update` then refuses. The options are in `contract.json`, in the collection's entry. Give the collation of the new collection to every `aggregate` below, as its second argument: `aggregate([ … ], { collation: { … } })`, or `{ collation: { locale: "simple" } }` when the new collection has none and the old one has. Otherwise MongoDB refuses the copy, and step 2 misses values of `_id` that differ only in what the collation ignores, such as letter case. MongoDB cannot copy into a time series collection this way: if the contract declares `timeseries`, stop and ask the user.
2. Look for an `_id` that two documents for the same new collection have. For each old collection that has documents for a new collection that exists already, run `db.getCollection("<old collection>").aggregate([{ $match: { … } }, { $lookup: { from: "<new collection>", localField: "_id", foreignField: "_id", as: "other" } }, { $match: { "other.0": { $exists: true } } }])`, where the first `$match` picks the model's documents by what tells them apart, such as a discriminator field. When two old collections become one, run it also from one old collection to the other. If it finds any, stop and ask the user what to do with each: the copy in step 3 skips a document whose `_id` is there already, without a word, and dropping the old collection would then delete it.
3. Copy each model's documents into its own collection: `db.getCollection("<old collection>").aggregate([{ $match: { … } }, { $merge: { into: "<new collection>", whenMatched: "keepExisting" } }])`. Leave out `$match` when all documents of the old collection go to the same new one.
4. Check that every document of each old collection is in the new collection of its model, by its `_id` and with the same content, except where the user decided otherwise in step 2. Look also for documents that no `$match` picked. The copy takes no indexes and no validator along. The next `db update` creates those the contract declares. It drops an index the contract does not declare. So if `db.getCollection("<old collection>").getIndexes()` shows others that the project needs, declare them in the contract source on the model that is now stored in the new collection, and run `prisma contract emit`. If one cannot be declared, ask the user. Only then drop the old collections, never one that a model is still stored in, and run `prisma db update`.

Prisma now leaves alone every collection whose name begins with `prisma_`, except `prisma_swap_`. If a database still has one that no model uses, `db update` no longer offers to drop it, and `db verify --strict` no longer reports it. Drop it yourself if it is yours and you do not need it. Do not drop `prisma_signatures`, `prisma_config` or `prisma_ledger`, or one that a later release of Prisma made.
