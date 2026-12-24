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
        - '\.query\s*\.\s*(?:from|rawCommand)\b'
        - '\bmongoStatic\s*[<(]'
        - '\bmongoQuery\s*[<(]'
        - '\bmongoRaw\s*[<(]'
        - '\bmongoOrm\s*[<(]'
        - '\braw\s*\.\s*collection\s*\('
        - '\.roots\b'
---

This applies to an extension, middleware or driver that supports MongoDB.

## `mongo-statistics-count-matched-documents`

**This still compiles.** For an update, `affectedRows` is now `matchedCount` plus `upsertedCount`, where it was `modifiedCount`. Deletes do not change.

- **Middleware** that reports or compares `affectedRows` of a MongoDB statement, for example in `activityEnded`, gets the higher number. If it means "how many documents changed", that number is no longer there for `execute`.
- **Middleware that answers a statement** in `intercept.onExecute` returns the documents that matched.
- **A driver** must yield `matchedCount` for an update. Without it, `execute` fails with `RUNTIME.MONGO_STATISTICS_RESULT_INVALID`, whose `countField` is now `matchedCount` in place of `modifiedCount`. Test doubles that yield only `{ modifiedCount }` need `matchedCount` too.

## `mongo-client-names`

For a contract that is only known as `MongoContract`, and in tests:

- **`contract.roots` no longer holds collection names.** Its keys are the names of the models, unless the author of the contract named the roots. A contract emitted by an earlier release still has collection names there. To list the collections, read `contract.storage.namespaces.unbound.entries.collection`. To find a model's collection, read `storage.collection` of the model.
- **`mongoQuery(...).from(name)`, `from(name)` inside `lookup`, and `mongoRaw(...).collection(name)`** take a collection's name, not a key of `roots`. If the contract names its own `roots`, a root's name can also be another model's collection, and the call then compiles and uses that collection, also to update and delete. `from` refuses a collection that stores several root models, with `ORM.OPERATION_UNSUPPORTED`; use `rawCommand(...)` for it. An unknown name still throws `ORM.MODEL_UNKNOWN`, whose payload now has `collection` in place of `root`.
- **`mongoOrm(...)`** has the keys of `contract.roots`: `orm.User`, where it was `orm.users`.
- **`query` of `mongoStatic(...)` and of a client is now `mql`.** `db.query(plan)` and `db.execute(plan)` run a plan.

An extension's own contract gets the new names in `roots` when it is next emitted. No hash changes, so its migrations stay as they are.
