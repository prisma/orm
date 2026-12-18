---
changes:
  - id: mongo-prisma-collections-renamed
    summary: |
      On MongoDB, Prisma's own collection `_prisma_migrations` is replaced by `prisma_signatures`, `prisma_config` and `prisma_ledger`. Extension code and tests that read `_prisma_migrations` read the new collections: `prisma_signatures` for which contract a space is at (`_id` is the space), `prisma_config` for the policies (one document, `_id: 1`, field `policies`), `prisma_ledger` for the ledger (no `type` or `edgeId`).
    detection:
      glob: "**/package.json"
      matches:
        - '"@prisma/orm-(?:mongo|family-mongo|target-mongo|adapter-mongo)"'
  - id: mongo-prisma-collections-api-breaks
    summary: |
      In `@prisma/orm-family-mongo`, `MongoControlAdapter` and `PrismaCollectionOperations` gain `missingPrismaCollections` and `recordDatabasePolicies`; `updateSignature` no longer takes the checked policies; `initSignature` takes no policies and returns whether it wrote the signature; `writeLedgerEntry` is `writeLedgerEntries`, which takes a run's entries, without `edgeId`, and the storage hash the run started from. `ContractSignatureSwapFailure` loses the kinds `policiesMoved` and `policiesUnreadable`, and `signatureSwapFailure` its third parameter. `MongoControlAdapter.updateSignature` takes the hashes it compares as one object, and `FilterEvaluator` follows a path through an array into its elements, as MongoDB does. The MongoDB migration runner, and a direct sign of a MongoDB database, refuse with `MIGRATION.PRISMA_TABLES_MISSING` until Prisma's own collections exist.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      contains:
        - "PrismaCollectionOperations"
        - "MongoControlAdapter"
        - "signatureSwapFailure"
        - "ContractSignatureSwapFailure"
        - "policiesMoved"
        - "policiesUnreadable"
        - "updateSignature"
        - "FilterEvaluator"
---

# Prisma's own collections on MongoDB have new names

## `mongo-prisma-collections-renamed`

Search extension code and tests for `_prisma_migrations`, outside `node_modules`, build output and the extension's recorded migrations, and only where they work with MongoDB. Read the recorded migrations too, but do not edit them: a migration's hash covers its operations. If a recorded migration that names `_prisma_migrations` will still run on a database that has not applied it, stop and tell the extension's author; the author decides how to replace it. In each other match, read `prisma_signatures` where the code reads a space's signature (`_id` is the space; there is no `space`, `contractJson`, `canonicalVersion`, `appTag` or `meta`), `prisma_config` where it reads the policies (one document, `_id: 1`, field `policies`), and `prisma_ledger` where it reads the ledger (no `type` or `edgeId`). Both collections also hold documents of the space `_prisma`; code that lists every space should leave them out.

A test that runs the MongoDB migration runner or signs a database directly, without the commands or the control client, first creates Prisma's own collections by applying the target's `_prisma` contract space. With the control client: `await createMongoControlClient({ connection: url }).bringPrismaContractSpaceUpToDate()` from `@prisma/orm-mongo/control`, then `close()` the client. Without it:

```ts
import { createMongoFamilyInstance, mongoFamilyDescriptor } from '@prisma/orm-family-mongo/family/control';
import { createControlStack, PRISMA_CONTRACT_SPACE_ID } from '@prisma/orm-framework/components/control';
import mongoAdapterDescriptor from '@prisma/orm-target-mongo/adapter/control';
import mongoControlDriver from '@prisma/orm-target-mongo/driver/control';
import { mongoTargetDescriptor } from '@prisma/orm-target-mongo/target/control';
import { applyInstalledContractSpace } from '@prisma/orm-toolchain/migration-tools/spaces';

const driver = await mongoControlDriver.create(url);
try {
  const applied = await applyInstalledContractSpace({
    spaceId: PRISMA_CONTRACT_SPACE_ID,
    contractSpace: mongoTargetDescriptor.contractSpace!,
    driver,
    familyInstance: createMongoFamilyInstance(
      createControlStack({ family: mongoFamilyDescriptor, target: mongoTargetDescriptor, adapter: mongoAdapterDescriptor }),
    ),
    migrations: mongoTargetDescriptor.migrations,
    frameworkComponents: [],
  });
  if (!applied.ok) throw applied.failure;
} finally {
  await driver.close();
}
```

An extension's own contract space may not declare a collection named `prisma_signatures`, `prisma_config`, `prisma_ledger` or `_prisma_migrations`: the planner refuses such a contract, and the runner refuses it with `MIGRATION.CONTRACT_SPACE_VIOLATION`. To rename such a collection in an extension that ships migrations in its package:

1. With the Prisma release the extension supports today, map the model to another collection name in the extension's contract, emit it, and plan the migration in the extension's own space. Read it: it must rename the collection (`renameCollection`); if it drops the collection or creates a new one, stop and tell the extension's author.
2. Publish that version of the extension, and tell its users to apply it with `prisma db migrate` before they upgrade Prisma.
3. Then move the extension to this release. If a database may be set up from empty with the extension's migrations, plan a baseline in the extension's package, with the `prisma.config.ts` its migrations are planned with: `prisma migration plan --from @empty --name baseline`. This release creates `prisma_config`, `prisma_signatures` and `prisma_ledger` before the extension's migrations run, so an older migration that creates a collection of one of those names would stop on a new database; `db migrate` takes the shortest path from the empty contract, which is the baseline.

The baseline provides no invariants. If the ref a new database is migrated to in the extension's space requires invariants, `db migrate` keeps to the older path, which stops on the migration that creates the collection; stop and tell the extension's author, who decides how the extension's history should provide those invariants without that migration.

## `mongo-prisma-collections-api-breaks`

- In a class that implements `MongoControlAdapter`, add `missingPrismaCollections(driver)`, which returns the names of Prisma's own collections the database lacks, and `recordDatabasePolicies(driver, policies, checkedPolicies)`, which writes the policies to the database's config and, given `checkedPolicies`, only while the config still holds them, returning whether it wrote. Make `initSignature` take a destination without policies and return `false` when another process wrote the space's signature first. Drop the `checkedPolicies` parameter of `updateSignature`, and the `edgeId` of a ledger entry. Implement `PrismaCollectionOperations` the same way, without the driver parameter.
- `MongoControlAdapter.updateSignature(driver, space, expected, destination)` takes the hashes it compares as one object, `expected: { storageHash, profileHash? }`, where it took `expectedFrom`, the storage hash: pass `{ storageHash: expectedFrom }`. When `expected` gives a profile hash, the swap also requires it. A class that implements the adapter takes the object and compares the profile hash when it is given. `PrismaCollectionOperations.updateSignature(space, expected, destination)` takes the same object.
- `writeLedgerEntry(driver, space, entry)` is `writeLedgerEntries(driver, space, startedFrom, entries)` on `MongoControlAdapter`, and `writeLedgerEntries(space, startedFrom, entries)` on `PrismaCollectionOperations`: one call writes the entries of one run, in order. `startedFrom` is the storage hash the space's signature recorded when the run began, or `null` when it had none. A class that implements the adapter looks up, once per call, the latest entry that reached `startedFrom`, writes each entry once for its migration, `startedFrom` and that entry, as `@prisma/orm-target-mongo`'s adapter does by deriving the entry's `_id` from them, and reads the ledger in the order of `appliedAt`. A caller passes `[entry]` for one entry.
- `FilterEvaluator`, from `@prisma/orm-target-mongo/target/control`: A migration check's filter now follows a field path that meets an array, before its last part, into the array's elements, as a MongoDB query does: `options.pipeline.$lookup.from` reaches the `from` of each `$lookup` stage in a view's pipeline. Before, such a path found nothing, so a comparison on it never held and `$ne` always did. The value at the end of the path is still compared whole: `{ bsonType: 'string' }` does not match `bsonType: ['string', 'null']`. Code that evaluates its own filters with it, or a test that relied on a path through an array finding nothing, changes accordingly.
- Code that passed the checked policies to `updateSignature`, or `databasePolicies` on the destination of `initSignature` or `updateSignature`, calls `recordDatabasePolicies` after the signature instead.
- Code that switched on `ContractSignatureSwapFailure`'s `policiesMoved` or `policiesUnreadable` removes those cases: a signature's swap no longer looks at the policies. Call `signatureSwapFailure(found, expectedStorageHash)` with two arguments.
