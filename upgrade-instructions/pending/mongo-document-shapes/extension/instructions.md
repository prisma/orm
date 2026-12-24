---
changes:
  - id: mongo-document-shapes
    summary: |
      Every collection in the `storage` of a MongoDB contract now has `documentShapes`, the shapes of the documents it holds, and every MongoDB storage hash changes when a contract is next emitted. An extension that ships a MongoDB contract space emits its contract and adds a migration. Code that builds a MongoDB contract by hand and passes it to a reader writes the key for all collections or for none.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs,json}"
      matches:
        - '"targetFamily"\s*:\s*"mongo"'
        - '\bbuildMongoContractFromDefinition\b'
        - '\bbuildMongoStorage\b'
        - '\bnew\s+MongoCollection\s*\('
---

## `mongo-document-shapes`

**An extension that ships a contract space for MongoDB.** Emit its contract again and add a migration from the old contract to the new one. The migration has no operations when nothing else changed. Do not edit a migration you have released: databases that ran it never get the edit. Publish both together, so that a project's next `prisma db migrate` or `prisma db update` applies the migration.

**A contract source of your own.** A source that calls `buildMongoContractFromDefinition` from `@prisma/orm-family-mongo/contract-ts/contract-builder` needs no change to get `documentShapes`. The builder can now return four more kinds of refusal, each with the key of the field or relation: `storedNameSharedWithEmbed`, `documentIdOnVariant`, `embeddedListAsDocumentId` and `valueObjectAsDocumentId`. Add wording for them.

**Code that calls `buildMongoStorage`, or constructs `MongoCollection`.** Give each collection its `documentShapes`: `collectionDocumentShapesOf(models)` from `@prisma/orm-family-mongo/contract` returns them by collection name, and a collection it does not return gets `[]`. A contract with the key on some collections and not on others is refused when it is read.
