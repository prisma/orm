---
changes:
  - id: mongo-extension-prisma-collection-prefix
    summary: |
      On MongoDB, the contract of an extension may no longer declare a collection whose name begins with `prisma_`, because those names are Prisma's own. A project that uses such an extension is refused with "takes a name reserved for Prisma's own collections".
    detection:
      glob: "**/*.{prisma,ts,mts,cts,json}"
      matches:
        - '@@map\(\s*(?:name:\s*)?"prisma_(?!swap_)'
        - '\bmodel\s+prisma_(?!swap_)'
        - '\bcollection:\s*[''"]prisma_(?!swap_)'
        - '"collection"\s*:\s*(?:"prisma_(?!swap_)|\{[^{}]*"prisma_(?!swap_))'
---

## `mongo-extension-prisma-collection-prefix`

This applies only to an extension with a MongoDB contract of its own that stores a model in a collection whose name begins with `prisma_`. Names that begin with `prisma_swap_` are still allowed. Prisma's own collections, `prisma_signatures`, `prisma_config`, `prisma_ledger` and `_prisma_migrations`, were refused before this change already: these steps are not for them. To be sure, look at the extension's emitted `contract.json`: `storage.namespaces.unbound.entries.collection` lists every collection.

1. If the collection is a time-series collection (`timeseries` in its options), stop and ask the author, because these steps don't work for it, and its documents have to be moved in every project that uses the extension.
2. In the extension's contract source, map the model to another name, preferably one that begins with the extension's name, such as `@@map("audit_locks")`. Keep the name of the model. Run `prisma contract emit`. Change the name also in code of the extension that doesn't go through the contract, such as calls of the `mongodb` driver and aggregation stages.
3. Run `prisma migration plan --name rename-locks` in the extension's project. **The plan has to rename `prisma_locks` to `audit_locks` and drop nothing.** If it doesn't, for example because the control policy of the collection isn't `managed`, stop and ask the author: the documents would stay behind in the old collection. Keep the extension's earlier migrations, because a database that has run them needs the new one to follow.
4. Publish a new version with the new contract, the new migration and the new head ref, and tell the projects that use the extension three things:
   - They don't rename the collection by hand. The extension's migration does it, with `prisma db migrate` or `prisma db update`, in every database. `prisma db init` refuses the new version, because it only adds.
   - The application has to be stopped before that command, and deployed with the new version after it. An old version that writes in between creates `prisma_locks` again.
   - When no old version runs any more, `db.getCollection("prisma_locks").countDocuments()` has to be 0 in every database. If it isn't, they copy these documents before anybody runs `prisma db update`, which would drop them.
