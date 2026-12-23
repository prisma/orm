---
changes:
  - id: mongo-prisma-collections-renamed
    summary: |
      On MongoDB, Prisma's own collection `_prisma_migrations` is replaced by `prisma_signatures` (one document per contract space: `_id` is the space, with `storageHash`, `profileHash`, `invariants`, `updatedAt`), `prisma_config` (at most one document, `_id: 1`, the database's policies in `policies`) and `prisma_ledger` (one document per applied migration). The first `db migrate`, `db update`, `db init` or `db sign` of this release migrates the Prisma contract space from its earlier contract to this release's: it copies the documents and drops `_prisma_migrations`. Code, scripts and project docs that read `_prisma_migrations` read the new collections instead.
    detection:
      glob: "**/package.json"
      matches:
        - '"@prisma/orm-mongo"'
  - id: mongo-check-paths-cross-arrays
    summary: |
      On MongoDB, a migration check whose field path passes through an array now looks into the array's elements, as a MongoDB query does, where before it found nothing. Only checks written by hand in a project's `migration.ts` can be affected.
    detection:
      glob: "**/migrations/**/ops.json"
      matches:
        - '"kind": "field"'
---

# Prisma's own collections on MongoDB have new names

## `mongo-prisma-collections-renamed`

Check first that the project uses MongoDB: its `prisma.config.ts` imports from `@prisma/orm-mongo`. On the other databases `_prisma_migrations` is the table Prisma 7 kept, which Prisma 8 leaves alone; change nothing for it.

Every service and pipeline that changes a MongoDB database must move to this release at the same time. Stop every command of a release candidate that could change a database, including a deploy still running, before the first command of this release runs against it: a record a release candidate's command writes while that migration runs can be lost with the table or collection it wrote to. Tell the user, before the first deploy: back up each database first, and once a command of this release has started to change a database, even if it failed, do not roll a deploy back to a release candidate. (A command that stopped at one of the checks below changed nothing.) A release candidate's command-line tool no longer finds the copied records, concludes the database was never migrated, and applies every migration again from the beginning; restore the backup instead. If that has already happened, tell the user that the database's migrations ran a second time and must be checked; the `_prisma_migrations` collection the older tool created again holds nothing this release reads.

Search the project for `_prisma_migrations`, outside `node_modules`, build output and planned migrations. Search planned migrations too, but only to read: a migration's hash covers its operations, so this upgrade does not edit them. If a planned migration that names `_prisma_migrations` will still run on a database that has not applied it, stop and tell the user; the user decides how to replace it. In each other match:

- Where it reads which contract a space was signed with, its hashes or its invariants, read `prisma_signatures`. A document's `_id` is the space; the field `space` is gone, and so are `contractJson`, `canonicalVersion`, `appTag` and `meta`.
- Where it reads the policies from `meta.policies` on the application's signature, read the `policies` field of the one document of `prisma_config`.
- Where it reads the ledger (documents with `type: "ledger"`), read `prisma_ledger`. Its documents have no `type` and no `edgeId`.

`prisma_signatures` and `prisma_ledger` also hold documents of the space `_prisma`, the Prisma contract space. Code or a doc that lists every space should leave it out or say it is there. For example:

```js
// Before
db._prisma_migrations.find({ type: { $exists: false } }, { space: 1, storageHash: 1 })

// After
db.prisma_signatures.find({ _id: { $ne: '_prisma' } }, { storageHash: 1 })
```

A test or script that runs the MongoDB migration runner or signs a database directly, without the commands or the control client, now fails on a database this release's commands have not touched: with `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND` on a database a release candidate set up, and with `MIGRATION.PRISMA_TABLES_MISSING` on one that has neither the release candidates' collection nor Prisma's. Before it, bring the Prisma contract space up to date with the control client of the database package:

```ts
import { createMongoControlClient } from '@prisma/orm-mongo/control';

const client = createMongoControlClient({ connection: url });
try {
  await client.bringPrismaContractSpaceUpToDate();
} finally {
  await client.close();
}
```

A role that runs Prisma's commands or `db verify` needs `listCollections` on the database and read access to the three collections, and the commands that change the database need write access too; MongoDB's `read` and `readWrite` roles on the database give them. A custom role granted `_prisma_migrations` by name needs the same grants on the new collections.

The first command checks what it finds before it changes anything, and stops with a message that names the collection. It cannot tell every collection of the project's own from Prisma's (see the third item), so the agent also asks the user, as below:

- A document in `_prisma_migrations` that no release candidate wrote, since the collection is dropped once its documents are copied. Copy the document to a collection of the project's own, delete it from `_prisma_migrations`, then run the command again.
- A view that reads from `_prisma_migrations`. Drop it, run the command, then create it again over the new collections. The check finds a view through `viewOn` and through `$lookup`, `$graphLookup` and `$unionWith` up to three levels deep, but not inside `$facet`, so before the first command, list the database's views and look for any whose definition mentions `_prisma_migrations`.
- A view, or a project's own collection, named `prisma_signatures`, `prisma_config` or `prisma_ledger`, unless the collection has the form below. Prisma takes `prisma_config` or `prisma_ledger` as its own only when it has the validator Prisma creates it with, and `prisma_signatures` when its validator declares `_id`, `storageHash` and `profileHash` as strings and `invariants` as an array, which a later release's collection also does. A project's collection whose validator happens to declare those four fields passes that check, so look at any `prisma_signatures` the database already has, and its validator, before the first command runs. The planner refuses a contract that declares a collection of one of these names or `_prisma_migrations`. To rename the project's collection, follow the steps below.

**Renaming a project's own collection of one of Prisma's names.** The first command usually stops on such a database before it changes anything there, so a database it stopped on is still as the release the project used before left it. It does not stop on a project's own `prisma_config` that has exactly the form Prisma creates: it takes that collection as Prisma's and replaces the policies in it. So before the first command of this release that changes a database runs against it, ask the user whether the project has a collection named `prisma_signatures`, `prisma_config` or `prisma_ledger`; if it has, rename it as below first.

- A collection no model maps to, one the application creates and uses itself, is renamed by hand: `db.<collection>.renameCollection('<other name>')`, then change the code that names it. Do this only on a database the checks under "Before step 1" show has not started, and only once the user confirms the collection is the project's.
- A collection a model maps to is renamed with the release the project used before, through a migration, by the steps below. Renaming it by hand would leave the contract signature at a contract whose collection no longer exists, and only `db update` or `db sign` could move it on, which a database whose change policy permits only migrations refuses.
- Two cases may still rename a mapped collection by hand: a project that changes its databases with `db update` and has no migrations, as step 4 says, and a database that records no contract signature for the contract space whose model maps to it. The same two checks apply to these.

Before step 1, find out which databases this release has already started to change. The first command of this release that changes a database migrates the Prisma contract space from its earlier contract, the release candidates', to this release's, and a command that reaches several databases, such as a deploy, may migrate some of them, or part of one, before it stops on another. That migration creates `prisma_signatures` before it copies anything, so a database has not started only while it has no collection `prisma_signatures` that Prisma created, one whose validator declares `_id`, `storageHash` and `profileHash` as strings and `invariants` as an array.

- **How to tell:** check directly whether the database has a `prisma_signatures` that Prisma created and whether `_prisma_migrations` still exists, for example by asking the user to look. `prisma db verify` reports `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND` both before the migration starts and after one that stopped part way, so it does not tell them apart. Act on the error code, never on the wording of `why`.
- **Ownership:** the form only shows that Prisma created `prisma_signatures` when the project has no collection of those names of its own. `prisma_config` and `prisma_ledger` are taken as Prisma's only with the exact validators Prisma creates them with. If the project might have one, ask the user whose it is before running any command against that database again.
- **Never go back to a release candidate** against a database a command of this release has started to change, even if that command failed, or whose state or ownership is unknown: see the warning about rolling back above. Run this release's usual command against it again instead, once ownership is settled: it finishes the migration.
- **If any database has started,** stop before step 3 and tell the user which ones. The rename migration of step 3 would reach them with the next deploy, and there the collection of that name may now hold Prisma's records, which it would rename. A started migration does not show who owns the collection, so the user settles that for each of those databases and decides how they skip the rename.
- **Once every database is known not to have started,** run steps 1 to 6 against every database.

1. Keep, or put back, the Prisma release the project used before, and run steps 2 to 4 with it.
2. Map the model to another collection name in the contract, and emit the contract.
3. Run `prisma migration plan`. Read the migration: it must rename the collection (`renameCollection`). If it drops the collection or creates a new one instead, stop and tell the user, since applying it would lose the collection's documents.
4. Apply it to every database the project deploys to with `prisma db migrate`, which a database whose change policy permits only migrations accepts. A project that changes its databases with `db update` and has no migrations runs `prisma db update` instead, and reads its plan the same way.
5. Upgrade to this release. If the project has migrations and a database may ever be set up from empty, plan a baseline: `prisma migration plan --from @empty --name baseline`. This release creates `prisma_config`, `prisma_signatures` and `prisma_ledger` before the project's migrations run, so an older migration that creates a collection of one of those names would stop on a new database; `db migrate` takes the shortest path from the empty contract, which is the baseline.
6. Run `prisma db migrate`, or `prisma db update`, as usual.

The baseline provides no invariants. If the ref a new database is migrated to requires invariants, `db migrate` keeps to the older path, which stops on the migration that creates the collection; stop and tell the user, who decides how the project's history should provide those invariants without that migration.

MongoDB commits each command as it runs, so a first command that is interrupted part way leaves the Prisma contract space's migration part done. Until it has finished, commands that only read report `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`, as they do for any contract space that is behind. Run the command again: it finishes the migration and copies no document twice.

## `mongo-check-paths-cross-arrays`

A migration check's filter now follows a field path that meets an array, before its last part, into the array's elements, as a MongoDB query does: `options.pipeline.$lookup.from` reaches the `from` of each `$lookup` stage in a view's pipeline. Before, such a path found nothing, so a comparison on it never held and `$ne` always did. The value at the end of the path is still compared whole: `{ bsonType: 'string' }` does not match `bsonType: ['string', 'null']`.

Look in the project's migrations for checks written by hand: a `precheck` or `postcheck` filter in a `migration.ts`, as opposed to one the planner wrote. For each whose field path passes through an array in the documents it reads, work out whether it now gives another result. A migration's hash covers its operations, so do not edit one; if such a check belongs to a migration that will still run on a database that has not applied it, and its result changes, stop and tell the user, who decides how to replace it. A check in a migration every database has already applied needs nothing.
