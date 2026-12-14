---
changes:
  - id: mongo-prisma-collections-renamed
    summary: |
      On MongoDB, Prisma's own collection `_prisma_migrations` is replaced by `prisma_signatures`, `prisma_config` and `prisma_ledger`. Extension code and tests that read `_prisma_migrations` read the new collections: `prisma_signatures` for which contract a space is at (`_id` is the space), `prisma_config` for the policies (one document, `_id: 1`, field `policies`), `prisma_ledger` for the ledger (no `type` or `edgeId`).
    detection:
      glob: "**/*"
      matches:
        - '\b_prisma_migrations\b'
  - id: mongo-prisma-collections-api-breaks
    summary: |
      In `@prisma/orm-family-mongo`, `MongoControlAdapter` and `ContractSignatureOperations` gain `missingPrismaCollections` and `recordDatabasePolicies`; `updateSignature` no longer takes the checked policies; `initSignature` takes no policies and returns whether it wrote the signature; `writeLedgerEntry` takes no `edgeId`. `ContractSignatureSwapFailure` loses the kinds `policiesMoved` and `policiesUnreadable`, and `signatureSwapFailure` its third parameter. The MongoDB migration runner, and a direct sign of a MongoDB database, refuse with `MIGRATION.PRISMA_TABLES_MISSING` until Prisma's own collections exist.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      contains:
        - "ContractSignatureOperations"
        - "MongoControlAdapter"
        - "signatureSwapFailure"
        - "ContractSignatureSwapFailure"
        - "policiesMoved"
        - "policiesUnreadable"
---

# Prisma's own collections on MongoDB have new names

## `mongo-prisma-collections-renamed`

Search extension code and tests for `_prisma_migrations`, outside `node_modules`, build output and the extension's recorded migrations, and only where they work with MongoDB. Read the recorded migrations too, but do not edit them: a migration's hash covers its operations. If a recorded migration that names `_prisma_migrations` will still run on a database that has not applied it, stop and tell the extension's author; the author decides how to replace it. In each other match, read `prisma_signatures` where the code reads a space's signature (`_id` is the space; there is no `space`, `contractJson`, `canonicalVersion`, `appTag` or `meta`), `prisma_config` where it reads the policies (one document, `_id: 1`, field `policies`), and `prisma_ledger` where it reads the ledger (no `type` or `edgeId`). Both collections also hold documents of the space `_prisma`; code that lists every space should leave them out.

A test that runs the MongoDB migration runner or signs a database directly, without the commands or the control client, first creates Prisma's own collections by applying the target's `_prisma` contract space: call `bringPrismaSpaceUpToDate` on the control client, or `applyInstalledContractSpace` from `@prisma/orm-toolchain/migration-tools/spaces` with the MongoDB target descriptor's `contractSpace`.

## `mongo-prisma-collections-api-breaks`

- In a class that implements `MongoControlAdapter`, add `missingPrismaCollections(driver)`, which returns the names of Prisma's own collections the database lacks, and `recordDatabasePolicies(driver, policies, checkedPolicies)`, which writes the policies to the database's config and, given `checkedPolicies`, only while the config still holds them, returning whether it wrote. Make `initSignature` take a destination without policies and return `false` when another process wrote the space's signature first. Drop the `checkedPolicies` parameter of `updateSignature`, and the `edgeId` of `writeLedgerEntry`'s entry. Implement `ContractSignatureOperations` the same way, without the driver parameter.
- Code that passed the checked policies to `updateSignature`, or `databasePolicies` on the destination of `initSignature` or `updateSignature`, calls `recordDatabasePolicies` after the signature instead.
- Code that switched on `ContractSignatureSwapFailure`'s `policiesMoved` or `policiesUnreadable` removes those cases: a signature's swap no longer looks at the policies. Call `signatureSwapFailure(found, expectedStorageHash)` with two arguments.
