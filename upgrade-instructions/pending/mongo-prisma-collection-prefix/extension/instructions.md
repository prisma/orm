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

This applies only to an extension with a MongoDB contract of its own that stores a model in a collection whose name begins with `prisma_`. Names that begin with `prisma_swap_` are still allowed. The names of Prisma's own collections, `prisma_signatures`, `prisma_config`, `prisma_ledger` and `_prisma_migrations`, were refused before this change already: the steps below are not for them, and such a collection must not be renamed by hand. Do what the refusal says instead. To be sure, look at the extension's emitted `contract.json`: `storage.namespaces.unbound.entries.collection` lists every collection.

1. In the extension's contract source, map the model to another name, preferably one that begins with the extension's name, such as `@@map("audit_locks")`. Run `prisma contract emit`. Change the name also in code of the extension that does not go through the contract, such as calls of the `mongodb` driver and aggregation stages.
2. Run `prisma migration plan --name rename-locks` in the extension's project. The plan has one operation that renames the collection, with its documents and indexes. For a time-series collection, see below. Keep the extension's earlier migrations: a database that has run them needs the new one to follow.
3. Publish a new version with the new contract, the new migration and the new head ref. Projects that install it rename the collection with their next `prisma db migrate` or `prisma db update`, which run the extension's migrations.

**A time-series collection** (`timeseries` in the collection's options) is not renamed by Prisma. Its model has `controlPolicy: 'tolerated'`, because MongoDB refuses a validator on such a collection. In place of step 2:

1. Run `prisma migration plan --name rename-locks`. The plan creates the new collection, for new databases, and does not touch the old one: `createCollection('audit_locks', { timeseries: … })`, without a `validator`. If it has a `validator`, set the control policy first and plan again. Do not add a `dropCollection` of the old collection, because it would delete the documents of a user who has not moved them.
2. Tell your users to move the documents by hand before they install the new version, as the instructions for applications with this name (`mongo-prisma-collection-prefix`) say, and to drop the old collection only once they have checked the copy. Give them the new collection's name and its `timeseries` options. The migration then skips the creation, because the collection is there with these options.
3. Tell them to create the new collection with these options only. If it also has `expireAfterSeconds`, the migration stops with `MIGRATION.PRECHECK_FAILED`. They can set it after the migration: `db.runCommand({ collMod: "audit_locks", expireAfterSeconds: <seconds> })`.

Tell your users two things:

- **Stop every write to the extension's collection before the migration, until the application with the new version runs.** A deploy usually migrates first. If the application with the old version writes in between, MongoDB creates the old collection again, and those documents are left behind.
- `prisma db init` refuses the new version, on an existing database and on a new one: it applies the extension's whole history and allows only operations that add, and a rename is not one. Use `prisma db update` or `prisma db migrate`.
