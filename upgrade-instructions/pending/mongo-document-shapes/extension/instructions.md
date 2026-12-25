---
changes:
  - id: mongo-document-shapes
    summary: |
      Every collection in the `storage` of a MongoDB contract now has `documentShapes`, the shapes of the documents it holds, and every MongoDB storage hash changes when a contract is next emitted. An extension that ships a MongoDB contract space emits its contract and adds a migration. `buildMongoStorage` requires the key on each collection it is given. Code that builds a MongoDB contract another way writes the key for all collections or for none.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs,json}"
      matches:
        - '"targetFamily"\s*:\s*"mongo"'
        - '\bbuildMongoContractFromDefinition\b'
        - '\bbuildMongoStorage\b'
        - '\bnew\s+MongoCollection\s*\('
---

## `mongo-document-shapes`

**An extension that ships a contract space for MongoDB.** The new contract cannot be read by 8.0.1, which refuses it with `CONTRACT.VALIDATION_FAILED`. So:

1. In `peerDependencies`, require the `@prisma/orm-*` release you are upgrading to, and no earlier one. An application that is still on 8.0.1 then keeps the version of your extension that it has.
2. Run `prisma contract emit` in the extension's package.
3. Run `prisma migration plan --name document-shapes --from <folder name of the last migration>`. Without `--from` it stops with `MIGRATION.PLAN_ORIGIN_UNKNOWN`, because the package has no database of its own. Then point the head ref at the new migration. If the package keeps it in `migrations/app/refs/head.json`, run `prisma migration ref set head <folder name of the new migration>`. If it keeps it in `migrations/refs/head.json`, set `hash` there to the `to` of the new `migration.json`. When nothing else changed, the migration has no operations, unless the filter of an index holds an object such as `{ "$oid": "…" }`: then it replaces that index, as `mongo-index-filter-values` describes. Do not edit a migration you have released: databases that ran it never get the edit.
4. Publish the contract and the migration in one version of the extension. An application installs it together with the Prisma release it requires, follows the instruction `mongo-document-shapes` for applications, and its `prisma db migrate` then applies your migration too.

   Warn applications that use `prisma db update` in your release notes. It can propose to drop your extension's collections, because the application's own contract does not list them, and it applies nothing until that is answered. They must run `prisma db update --dry-run` first and never agree to such a drop. **If the database's data protection policy is `data-loss-permitted`, `db update` drops the collections without asking.** If the dry run lists such a drop, they use migrations from now on: `prisma migration plan --name document-shapes`, which writes a baseline and a migration when the project has none, then `prisma db migrate`.

**A contract source of your own.** A source that calls `buildMongoContractFromDefinition` from `@prisma/orm-family-mongo/contract-ts/contract-builder` needs no change to get `documentShapes`. If documents hold a field that the source keeps out of its model, give it in `unmappedFields` of the model, so that no plan removes it. A variant can't map a name that its base has in `unmappedFields`, and an unmapped field that repeats one of its base must say the same. The builder can now return five more kinds of refusal: `storedNameSharedWithEmbed`, `storedNameSharedWithUnmapped`, `embeddedListAsDocumentId` and `valueObjectAsDocumentId`, each with the key of the field or relation, and `variantCollectionWithoutBaseCollection`, with the key of the variant's collection settings. Add wording for them.

**Code that calls `buildMongoStorage`, or constructs `MongoCollection`.** `buildMongoStorage` now requires `documentShapes` on each collection, so a call without it no longer compiles. `new MongoCollection` does not require it, but a contract without it is read as one that 8.0.1 wrote. Give each collection its `documentShapes`: `collectionDocumentShapesOf(models)` from `@prisma/orm-family-mongo/contract` returns them by collection name, and a collection it does not return gets `[]`. If documents hold fields that a model does not map, give them in the second argument, and list their stored names in `storage.unmappedFields` of the model. A variant lists only what its base does not. When a contract is read, each entry must have exactly the fields of a root model of the collection: those it maps and those it lists. A contract with the key on some collections and not on others is refused when it is read.
