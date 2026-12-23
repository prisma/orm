---
changes:
  - id: mongo-include-alias
    summary: |
      In the documents a MongoDB pipeline returns, the related documents of an include are under the include's alias, not always under the relation's name: when something else in the document is stored under that name, the alias has a number, such as `author_2`. Each element of `includes` in the state that `compileMongoQuery` (exported from `@prisma/orm-family-mongo/orm`) takes has a new required property `alias`, which sets that key.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bcompileMongoQuery\b'
        - '\bresultShape\b'
        - '\bMongoMiddleware\b'
        - '\bonRow\b'
---

## `mongo-include-alias`

Rows from `all()`, `first()` and `consume()` have the related documents under the relation's name, as before. Two kinds of code are affected.

**Code that builds an include by hand** and passes it to `compileMongoQuery`. Collections from `mongoOrm` or `createMongoCollection` set `alias` themselves.

- Add `alias` to each element of `includes`. Use the relation's name when no field and no embed relation of the model, or of one of its variants, is stored under that name and no other include in the state has it. Otherwise use a numbered form that nothing else has:

```ts
// Before
{ relationName: 'author', localField: 'author', /* … */ }

// After: a field is stored as `author`
{ relationName: 'author', alias: 'author_2', localField: 'author', /* … */ }
```

**Code that reads the plan or the raw documents of a query with an include**: the `plan` of a prepared read, such as `posts.include('author').prepared.all()`, or the plan and rows a middleware gets. This includes the `$lookup` and `$unwind` stages and the plan's `resultShape`.

- Where it looks for the related documents under the relation's name, use the include's alias. The two differ only when the names clash. Then the relation's name holds the stored field, and the alias is the `as` of the `$lookup` stage.
