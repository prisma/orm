---
changes:
  - id: mongo-orm-model-names
    summary: |
      On MongoDB, `db.orm` goes by model name: `db.orm.users` is now `db.orm.User`. The keys of `contract.roots`, which are these names, are the names of the models, and no longer of their collections. Two models in one collection are both there. A contract that an earlier release emitted, or whose author set `roots`, has other names.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,mjs,cjs}"
      matches:
        - '@prisma/orm-(?:family-)?mongo/(?:orm|static|runtime)\b'
        - '\bMongoOrmClient\b'
        - '\bmongoOrm\s*[<(]'
        - '\borm\s*(?:\?\.)?\s*\['
        - '\[\s*["'']orm["'']\s*\]'
        - '\broots\b'
---

## `mongo-orm-model-names`

This applies only to an extension that supports MongoDB. For a model `User` stored in the collection `users`, the key in `contract.roots`, and so in `mongoOrm(...)` and `db.orm`, is now `User`, where it was `users`.

**An old key still compiles if it is another model's name, and then reaches that model, also to update and delete.** If `Person` is stored in the collection `users`, beside a model `users`, `orm.users` was `Person`, and is now the model `users`.

**The entry `mongo-query-builder-names` changes the names in `from(...)` and `raw.collection(...)`.** Follow both before you run your tests on data that you need, and publish them as one release.

- **Find a model by its name, and not by a key that you know.** The contract of a user can have the old names, the new ones, or names that its author set. The key of a model is the one whose entry in `contract.roots` has this `model`. If the author set `roots`, there can be several, and each of them reaches the same documents. There can also be none. The model then isn't in `db.orm`: use `mongoRaw(...)` with its collection, or throw an error that names the model.
- **If your package exports a function that takes such a key,** your users' calls have to change when they emit their contract, and some compile unchanged. Name the argument in your release notes, and tell your users to follow the entry `mongo-orm-model-names` for applications.
- **Don't use a key of `contract.roots` as a collection's name.** Take `storage.collection` of the model that the entry names, in `contract.domain.namespaces.unbound.models`. Several entries can have the same collection.
- **Two models in one collection are both in `contract.roots`,** where only the last one in the contract was. A query on one of them also finds, updates and deletes the documents of the other, so a loop over `mongoOrm(...)` handles these documents twice. If it takes only one of the models, each row lacks the fields that only the other has, without an error. Nothing in the contract says which model a user wants. So let the user name it, or go over the collections with `mongoRaw(...)`, whose rows have every stored field, with the driver's values.

If your package's own code or tests use `db.orm`, change the names as the entry for applications says. The extension's own contract gets the new keys when it is next emitted. No hash changes, so its migrations stay as they are.
