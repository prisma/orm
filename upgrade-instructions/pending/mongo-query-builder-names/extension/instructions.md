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

**These changes still compile, and then use other data or throw:**

- **`mongoQuery(...).from(name)`, `from(name)` inside `lookup`, and `mongoRaw(...).collection(name)` take a collection's name.** They took a key of `contract.roots`. The two differ if the author of the contract set `roots`. Such a key can be the name of another model's collection, and the call then uses this one, also to update and delete. Look at every caller that passes a name on, also as a string. To list the collections, read `contract.storage.namespaces.unbound.entries.collection`. To find the collection of a model, read its `storage.collection`.
- **`from(...)` throws `ORM.OPERATION_UNSUPPORTED` for a collection that stores several root models,** because nothing in a document says to which of them it belongs. It used the fields of the model that `contract.roots` names for the collection. Use `mongoRaw(...).collection(name)`, whose values are the driver's, such as an `ObjectId` where `from(...)` gave a string. In a migration, use `rawAggregate(...)`, `rawUpdateMany(...)` or `deleteDocuments(...)`, or `rawCommand(...)` with a raw command.
- **`query` of a client runs a plan.** Code that takes the builder out of it, such as `const { query } = db`, takes `mql` instead.

**The rest is reported by the type checker, or changes only an error:**

- `query` of `mongoStatic(...)` is `mql`. `mongoQuery(...)` keeps its name.
- For a collection's name, use the type `CollectionName<TContract>` from `@prisma/orm-family-mongo/contract`. `LookupResult`, `LookupBuilder` and `LookupBuilderWithKey` take such a name as a type parameter, and `ModelOf` as its second, where they took the name of a root.
- An unknown name throws `ORM.COLLECTION_UNKNOWN` with `collection`, where it threw `ORM.MODEL_UNKNOWN` with `root`.

The extension's own contract and its migrations stay as they are.
