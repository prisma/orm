---
changes:
  - id: mongo-prisma-collections-renamed
    summary: |
      On MongoDB, Prisma's own collection `_prisma_migrations` is replaced by `prisma_signatures` (one document per contract space: `_id` is the space, with `storageHash`, `profileHash`, `invariants`, `updatedAt`), `prisma_config` (at most one document, `_id: 1`, the database's policies in `policies`) and `prisma_ledger` (one document per applied migration). The first `db migrate`, `db update`, `db init` or `db sign` of this release moves the documents and drops `_prisma_migrations`. Code, scripts and project docs that read `_prisma_migrations` read the new collections instead.
    detection:
      glob: "**/*"
      matches:
        - '\b_prisma_migrations\b'
---

# Prisma's own collections on MongoDB have new names

## `mongo-prisma-collections-renamed`

Check first that the project uses MongoDB: its `prisma.config.ts` imports from `@prisma/orm-mongo`. On the other databases `_prisma_migrations` is the table Prisma 7 kept, which Prisma 8 leaves alone; change nothing for it.

Every service and pipeline that changes a MongoDB database must move to this release at the same time. Once this release has moved a database's records, a release candidate's command-line tool no longer finds them, creates `_prisma_migrations` again, concludes the database was never migrated, and applies every migration again from the beginning. This release ignores a `_prisma_migrations` created again that way.

Search the project for `_prisma_migrations`, outside `node_modules`, build output and planned migrations. Search planned migrations too, but only to read: a migration's hash covers its operations, so this upgrade does not edit them. If a planned migration that names `_prisma_migrations` will still run on a database that has not applied it, stop and tell the user; the user decides how to replace it. In each other match:

- Where it reads which contract a space was signed with, its hashes or its invariants, read `prisma_signatures`. A document's `_id` is the space; the field `space` is gone, and so are `contractJson`, `canonicalVersion`, `appTag` and `meta`.
- Where it reads the policies from `meta.policies` on the application's signature, read the `policies` field of the one document of `prisma_config`.
- Where it reads the ledger (documents with `type: "ledger"`), read `prisma_ledger`. Its documents have no `type` and no `edgeId`.

`prisma_signatures` and `prisma_ledger` also hold documents of the space `_prisma`, the contract space of Prisma's own collections. Code or a doc that lists every space should leave it out or say it is there. For example:

```js
// Before
db._prisma_migrations.find({ type: { $exists: false } }, { space: 1, storageHash: 1 })

// After
db.prisma_signatures.find({ _id: { $ne: '_prisma' } }, { storageHash: 1 })
```

A test or script that runs the MongoDB migration runner or signs a database directly, without the commands or the control client, now fails with `MIGRATION.PRISMA_TABLES_MISSING` on a database the commands have not touched. Before it, apply the target's `_prisma` contract space: call `bringPrismaSpaceUpToDate` on the control client, or `applyInstalledContractSpace` from `@prisma/orm-toolchain/migration-tools/spaces` with the `contractSpace` of `mongoTargetDescriptor` from `@prisma/orm-target-mongo/target/control`.

A role that runs Prisma's commands or `db verify` needs `listCollections` on the database and read access to the three collections, and the commands that change the database need write access too; MongoDB's `read` and `readWrite` roles on the database give them. A custom role granted `_prisma_migrations` by name needs the same grants on the new collections.

The first command checks what it finds before it changes anything, and stops with a message that names the collection:

- A document in `_prisma_migrations` that no release candidate wrote, since the collection is dropped once its documents are moved. Copy the document to a collection of the project's own, delete it from `_prisma_migrations`, then run the command again.
- A view that reads from `_prisma_migrations`. Drop it, run the command, then create it again over the new collections.
- A view, or a project's own collection, named `prisma_signatures`, `prisma_config` or `prisma_ledger`. Prisma takes such a collection as its own only when it has the validator Prisma creates it with. Rename the project's collection with `db.<collection>.renameCollection('<other name>')` and map its model to the new name. The planner refuses a contract that declares a collection of one of these names or `_prisma_migrations`.

MongoDB commits each command as it runs, so a first command that is interrupted part way leaves part of the move done. Until it has finished, commands that only read report `CONTRACT.PRISMA_SPACE_BEHIND`. Run the command again: it finishes the move and copies no document twice.
