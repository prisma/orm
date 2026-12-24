---
changes:
  - id: mongo-statistics-count-matched-documents
    summary: |
      On MongoDB, the `affectedRows` of an update is the documents that matched plus the one an upsert inserted, and no longer the documents that changed. Middleware sees the new number, and a MongoDB driver must return `matchedCount`. The code still compiles.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,mjs,cjs}"
      matches:
        - '\baffectedRows\b'
        - '\bmodifiedCount\b'
        - '\bcountField\b'
  - id: mongo-client-names
    summary: |
      On the MongoDB client, `db.orm` goes by model name, `db.mql` builds plans, and `db.query(plan)` and `db.execute(plan)` run them. The query builder's `from(...)` and `raw.collection(...)` take collection names and do not read the contract's `roots`.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,mjs,cjs}"
      matches:
        - '\bquery\s*\.\s*(?:from|rawCommand)\b'
        - '\bmongoStatic\s*[<(]'
        - '\bmongoQuery\s*[<(]'
        - '\bmongoRaw\s*[<(]'
        - '\bmongoOrm\s*[<(]'
        - '\braw\s*\.\s*collection\s*\('
        - '\broots\b'
        - '\bLookup(?:Result|Builder|BuilderWithKey)\b'
        - '\bModelOf\b'
---

This applies to an extension, middleware or driver that supports MongoDB.

## `mongo-statistics-count-matched-documents`

**This still compiles.** For an update, `affectedRows` is now `matchedCount` plus `upsertedCount`, where it was `modifiedCount`. Deletes do not change.

- **Middleware** that reports or compares `affectedRows` of a MongoDB statement, for example in `activityEnded`, gets the higher number. If it means "how many documents changed", that number is no longer there for `execute`.
- **Middleware that answers a statement** in `intercept.onExecute` returns the documents that matched.
- **A driver** must yield `matchedCount` for an update. Without it, `execute` fails with `RUNTIME.MONGO_STATISTICS_RESULT_INVALID`, whose `countField` is now `matchedCount` in place of `modifiedCount`. Test doubles that yield only `{ modifiedCount }` need `matchedCount` too.

## `mongo-client-names`

For a contract that is only known as `MongoContract`, and in tests:

- **`contract.roots` no longer holds collection names.** Its keys are the names of the models. A contract emitted by an earlier release still has collection names there, or names its author chose. To list the collections, read `contract.storage.namespaces.unbound.entries.collection`. To find a model's collection, read `storage.collection` of the model.
- **`mongoQuery(...).from(name)`, `from(name)` inside `lookup`, and `mongoRaw(...).collection(name)`** take a collection's name, not a key of `roots`. A name from `roots` can also be another model's collection, and the call then compiles and uses that collection, also to update and delete. `from` refuses a collection that stores several root models, with `ORM.OPERATION_UNSUPPORTED`; use `rawCommand(...)` for it. An unknown name throws `ORM.COLLECTION_UNKNOWN` with `collection`, where it threw `ORM.MODEL_UNKNOWN` with `root`. In a helper that is generic over the contract, `from(name)` no longer compiles: take the builder as `QueryRoot<MongoContract>`, where `from` accepts any string and checks it when it runs, or let the caller pass what `from(...)` returns.
- **`mongoOrm(...)`** has the keys of `contract.roots`: `orm.User`, where it was `orm.users`.
- **The types of a lookup name the collection.** Where `LookupResult`, `LookupBuilder` and `LookupBuilderWithKey` took a root's name as a type parameter, and `ModelOf` as its second, they take a collection's name. `LookupResult._root` is now `_collection`.
- **`defineContract` takes no `roots`.** A TypeScript contract that sets it is refused, and the message gives the name to use for each. The types `ContractInput`, `ContractScaffold` and `ContractFactory` have lost their type parameter `Roots`: it was the last one of the first two, and the third of `ContractFactory`. A `ContractDefinition` has no `roots` either. `mongo()` and `mongoOrm(...)` refuse an older `contract.json` whose root names a variant.
- **`query` of `mongoStatic(...)` and of a client is now `mql`.** `db.query(plan)` and `db.execute(plan)` run a plan.

An extension's own contract gets the new names in `roots` when it is next emitted. No hash changes, so its migrations stay as they are.
