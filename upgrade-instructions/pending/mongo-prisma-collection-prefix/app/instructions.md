---
changes:
  - id: mongo-prisma-collection-prefix
    summary: |
      On MongoDB, a contract may no longer declare a collection whose name begins with `prisma_`, because those names are Prisma's own. `db init`, `db update`, `db migrate` and `migration plan` refuse it with "takes a name reserved for Prisma's own collections", and `db verify` and `db sign` report the collection as missing. Rename the collection.
    detection:
      glob: "**/*.{prisma,ts,mts,cts,json}"
      matches:
        - '@@map\(\s*(?:name:\s*)?"prisma_(?!swap_)'
        - '\bcollection:\s*[''"]prisma_(?!swap_)'
        - '"collection"\s*:\s*(?:"prisma_(?!swap_)|\{[^{}]*"prisma_(?!swap_))'
---

## `mongo-prisma-collection-prefix`

This applies only to a MongoDB project with a model stored in a collection whose name begins with `prisma_`, such as `@@map("prisma_locks")`. Names that begin with `prisma_swap_` are still allowed. To be sure, look at the emitted `contract.json`: `storage.namespaces.unbound.entries.collection` lists every collection, also one whose name comes from a constant.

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

**With `db update`:** rename the collection by hand before you run it. For each database:

1. In `mongosh`, run `db.getCollection("prisma_locks").renameCollection("app_locks")`. Documents, indexes and the validator stay as they are.
2. Run `prisma db update`. It has nothing to change and records the new contract.

Do this in the order given. `db update` does not read a collection whose name begins with `prisma_`. If you run it first, it refuses with `Cannot rename collection "prisma_locks" to "app_locks"` only when it can tell that documents would stay behind. When it can't, as after an update with `--db <url>` or in CI, it creates `app_locks` empty and only warns, `MIGRATION.COLLECTION_NOT_READ`. Do not create `app_locks` yourself before step 1 either: the rename then fails.

**Do not run `prisma db init`** on a database that has the old collection. It never notices that the documents are yours, creates the new collection empty, and gives the same warning.

If `app_locks` exists already and documents are still in `prisma_locks`, copy them, with the application's writes stopped:

1. Look for documents that are in both: `db.getCollection("prisma_locks").aggregate([{ $lookup: { from: "app_locks", localField: "_id", foreignField: "_id", as: "other" } }, { $match: { "other.0": { $exists: true } } }])`. If it finds any, ask the user which version to keep before you go on.
2. Copy the others: `db.getCollection("prisma_locks").aggregate([{ $merge: { into: "app_locks", whenMatched: "keepExisting" } }])`. It can be run again. If it stops because of a unique index or the validator, ask the user what to do with that document.
3. Check that `app_locks` has every document, and only then drop `prisma_locks`.

Prisma now leaves alone every collection whose name begins with `prisma_`. If a database still has one that no model uses, `db update` no longer offers to drop it, and `db verify --strict` no longer reports it. Drop it yourself if it is yours and you do not need it. Do not drop `prisma_signatures`, `prisma_config` or `prisma_ledger`, or one that a later release of Prisma made.
