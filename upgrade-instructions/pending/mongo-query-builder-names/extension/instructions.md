---
changes:
  - id: mongo-query-builder-names
    summary: |
      On the MongoDB client, `db.mql` builds plans, and `db.query(plan)` and `db.execute(plan)` run them. `from(...)` of the query builder and `raw.collection(...)` take the names of collections, and don't read the contract's `roots`. `from(...)` refuses a collection that stores several root models.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,mjs,cjs}"
      matches:
        - '\bquery\s*\.\s*(?:from|rawCommand)\b'
        - '\{[^}]*\bquery\b[^}]*\}\s*='
        - '\[\s*["'']query["'']\s*\]'
        - '\bmongoStatic\s*[<(]'
        - '\bmongoQuery\s*[<(]'
        - '\bmongoRaw\s*[<(]'
        - '\braw\s*\.\s*collection\s*\('
        - '@prisma/orm-(?:family-)?mongo/(?:query-builder|orm|static|runtime)\b'
        - '\bQueryRoot\b'
        - '\broots\b'
        - '\bLookup(?:Result|Builder|BuilderWithKey)\b'
        - '\bModelOf\b'
---

## `mongo-query-builder-names`

This applies only to an extension that supports MongoDB. `db.query.from('users')` is now `db.mql.from('users')`, and `db.query(plan)` runs a plan.

**If your package exports a function that takes such a name and passes it on, it now reaches other data in your users' applications, also to delete.** Take `purge(raw, name, filter)`, which calls `raw.collection(name)`. If a user's contract has `roots: { orders: 'PurchaseOrder' }` and another model is stored in the collection `orders`, their unchanged call `purge(db.raw, 'orders', filter)` still compiles. It deleted from `purchase_orders`, and now deletes from `orders`. You can't find these calls, so release this as a breaking change, name each argument that now takes a collection's name, and tell your users to replace the names as the entry `mongo-query-builder-names` for applications says.

**These changes still compile, and then use other data or throw:**

- **`mongoQuery(...).from(name)`, `from(name)` inside `lookup`, and `mongoRaw(...).collection(name)` take a collection's name.** They took a key of `contract.roots`. The two differ if the author of the contract set `roots`. Such a key can be the name of another model's collection, and the call then uses this one, also to update and delete. Look at every caller that passes a name on, also as a string. To find the collection of a model, read its `storage.collection`. A loop over the keys of `contract.roots` takes the collection of each root's `model` instead, and each collection once. Don't take the keys of `contract.storage.namespaces.unbound.entries.collection` for it: they can include collections that no key of `roots` stood for, and a loop that deletes would empty these, too.
- **`from(name)` can give other values although the name stays the same,** if the author of the contract gave a variant the name of its collection in `roots`. Take `roots: { tasks: 'Bug' }`, with `Bug` a variant of `Task`, and both stored in `tasks`. `from('tasks')` used the fields of `Bug`, and now uses those of `Task`. It reaches the same documents, but the variant's own fields have the driver's values, such as an `ObjectId` where `row.ownerId` was a string, so `row.ownerId === id` is false without an error. `_id` is usually a string, where it was an `ObjectId`. `mongoRaw(...)` gives the same values as before. If your package passes a user's name to `from(...)`, say this in your release notes, too.
- **`from(...)` throws `ORM.OPERATION_UNSUPPORTED` for a collection that stores several root models,** because nothing in a document says to which of them it belongs. It used the fields of the model that `contract.roots` names for the collection. Use `mongoRaw(...).collection(name)`, and for `findOneAndUpdate`, `findOneAndDelete` and `upsertOne` the commands that the entry `mongo-query-builder-names` for applications gives, which a package that depends only on `@prisma/orm-family-mongo` imports from `@prisma/orm-family-mongo/query-ast/execution`: `findOneAndUpdate` of `mongoRaw` returns the document from before the update, and not the one after it, and takes no `sort`. Its values are the driver's, such as an `ObjectId` where `from(...)` gave a string. A `MongoParamRef` that you give it isn't converted, so a filter finds nothing, and an insert can store a wrong value. In a migration, use `rawAggregate(...)`, `rawUpdateMany(...)` or `deleteDocuments(...)`, or `rawCommand(...)` with a command.
- **`query` of a client runs a plan.** Code that takes the builder out of it, such as `const { query } = db`, takes `mql` instead.
- **`ModelOf`, `LookupResult`, `LookupBuilder` and `LookupBuilderWithKey` take a collection's name as a type parameter,** where they took a key of `roots`; in `ModelOf`, it is the second. An old name gives `never`, or the model of another collection. Use the type `CollectionName<TContract>` from `@prisma/orm-family-mongo/contract` for it. The property `_root` of a `LookupResult` is now `_foreignCollection`.

**The rest is reported by the type checker, or changes only an error:**

- `query` of `mongoStatic(...)` is `mql`. `mongoQuery(...)` keeps its name.
- An unknown name throws `ORM.COLLECTION_UNKNOWN` with `collection`, where it threw `ORM.MODEL_UNKNOWN` with `root`.

The extension's own contract and its migrations stay as they are.
