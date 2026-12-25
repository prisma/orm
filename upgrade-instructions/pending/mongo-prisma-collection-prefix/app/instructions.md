---
changes:
  - id: mongo-prisma-collection-prefix
    summary: |
      On MongoDB, a contract may no longer declare a collection whose name begins with `prisma_`, because those names are Prisma's own. `db init`, `db update`, `db migrate` and `migration plan` refuse it with "takes a name reserved for Prisma's own collections". Rename the collection.
    detection:
      glob: "**/*.{prisma,ts,mts,cts}"
      matches:
        - '@@map\(\s*(?:name:\s*)?"prisma_(?!swap_)'
        - '\bcollection:\s*[''"]prisma_(?!swap_)'
---

## `mongo-prisma-collection-prefix`

This applies only to a MongoDB project with a model stored in a collection whose name begins with `prisma_`, such as `@@map("prisma_locks")`. Names that begin with `prisma_swap_` are still allowed.

Rename the collection in every database, with its documents. The way depends on how the project changes its databases.

First, in the contract source, map the model to another name, and run `prisma contract emit`:

```prisma
// Before
@@map("prisma_locks")

// After
@@map("app_locks")
```

Change the name also in code that does not go through the contract, such as calls of the `mongodb` driver and aggregation stages (`$lookup`, `$out`, `$merge`).

For each database, stop the application's writes to the collection until the application with the new contract is deployed. A write in between creates the old collection again, and its documents are left behind.

**With migrations** (`db migrate`): run `prisma migration plan --name rename-locks`. The plan has one operation, `Rename collection prisma_locks to app_locks`. Apply it to each database with `prisma db migrate`. The documents and indexes move with the collection.

**With `db update`:** the command refuses with `Cannot rename collection "prisma_locks" to "app_locks"`, because it does not read collections with such names. For each database:

1. In `mongosh`, run `db.getCollection("prisma_locks").renameCollection("app_locks")`. Documents, indexes and the validator stay as they are.
2. Run `prisma db update`. It has nothing to change and records the new contract.

Do not create `app_locks` yourself before step 1: the rename then fails, and `db update` would take the empty collection as the new one.

Prisma now leaves alone every collection whose name begins with `prisma_`. If a database still has one that no model uses, `db update` no longer offers to drop it, and `db verify --strict` no longer reports it. Drop it yourself if it is yours and you do not need it. Do not drop `prisma_signatures`, `prisma_config` or `prisma_ledger`.
