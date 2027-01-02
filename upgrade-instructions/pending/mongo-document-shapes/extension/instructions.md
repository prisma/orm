---
changes:
  - id: mongo-document-shapes
    summary: |
      Every collection in the `storage` of a MongoDB contract now has `documentShapes`, the shapes of the documents it holds, and every scalar there and in value objects names its data type. The storage hash of every MongoDB contract that has a collection changes when it is next emitted. An extension that ships a MongoDB contract space emits its contract and adds a migration. `buildMongoStorage` requires the key on each collection it is given. Code that builds a MongoDB contract another way writes the key for all collections or for none.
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
3. Run `prisma migration plan --name document-shapes --from <folder name of the last migration>`. If it reports no changes, because the contract has no collection, keep the head ref and skip the rest of this step. Without `--from` it stops with `MIGRATION.PLAN_ORIGIN_UNKNOWN`, because the package has no database of its own. Then point the head ref at the new migration. If the package keeps it in `migrations/app/refs/head.json`, run `prisma migration ref set head <folder name of the new migration>`. If it keeps it in `migrations/refs/head.json`, set `hash` there to the `to` of the new `migration.json`. When nothing else changed, its only operations are those of `mongo-number-fields` and `mongo-time-patterns`: one "Update validator" for each managed collection with an `Int`, `BigInt`, `Float`, `Time` or `Duration` field. A `Time` or a `Duration` that names an enum doesn't count. Do not edit a migration you have released: databases that ran it never get the edit.
4. Publish the contract and the migration in one version of the extension. An application installs it together with the Prisma release it requires, follows the instruction `mongo-document-shapes` for applications, and its `prisma db migrate` then applies your migration too.

**A contract source of your own.** A source that calls `buildMongoContractFromDefinition` from `@prisma/orm-family-mongo/contract-ts/contract-builder` needs no change to get `documentShapes`. If documents hold a field that the source keeps out of its model, give it in `unmappedFields` of the model, so that no plan removes it. This works only in a definition with `writesCollectionValidators: false`, because a validator would refuse the documents that hold the field, only for a model that is the one root model of its collection, and not for a model that has variants or is one. Otherwise the builder returns one of two new refusals: `unmappedFieldInSharedCollection`, with the `collection` and the `otherModel` in it, or `unmappedFieldUnsupported`, with the `problem`. Both name the field in `key`. Add wording for them. It also throws if a field of a model has a union type, which earlier releases built and read: the list can't record one yet.

**Code that calls `buildMongoStorage`, or constructs `MongoCollection`.** `buildMongoStorage` now requires `documentShapes` on each collection, so a call without it no longer compiles. `new MongoCollection` does not require it, but a contract without it is read as one that 8.0.1 wrote. Give each collection its `documentShapes`: `collectionDocumentShapesOf(models, dataTypeOf)` from `@prisma/orm-family-mongo/contract` returns them by collection name, and a collection it does not return gets `[]`. Keep the order of the entries, and entries that are equal: the order says which root model each belongs to. `dataTypeOf` returns the id of the data type that a codec represents, `codecLookup.descriptorFor(codecId).dataType`. If documents hold fields that a model does not map, build the contract with `buildMongoContractFromDefinition` instead, as described above, because it checks them. Beside `documentShapes`, the scalars of value objects need their data type too: `storedValueObjectsOf(valueObjects, dataTypeOf)` adds it. A contract with the key on some collections and not on others is refused when it is read.
