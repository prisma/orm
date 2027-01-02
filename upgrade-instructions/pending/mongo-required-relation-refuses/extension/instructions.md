---
changes:
  - id: mongo-required-relation-refuses
    summary: |
      On MongoDB, a contract can have an optional to-one relation (`nullable: true`) over a required key. In a plan's `resultShape`, a document that an include joins through a required relation has `nullable: false` and the new optional member `requiredBy`, and a read fails with `RUNTIME.DECODE_FAILED` if there is no such document. `MongoIncludeExpr`, which `compileMongoQuery` takes, has the same optional member.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bcompileMongoQuery\b'
        - '\bresultShape\b'
---

## `mongo-required-relation-refuses`

- **Code that builds an include by hand** and passes it to `compileMongoQuery` of `@prisma/orm-family-mongo/orm` needs no change: without `requiredBy`, a to-one include that finds no document reads as `null`, as before. To make the read fail, set `requiredBy` to what the error names: `{ relation: 'author', field: 'authorId', storedField: 'author_id', relatedModel: 'User', relatedField: 'id' }`. `field` and `relatedField` are names in the contract, and `storedField` is the name in the stored document.
- **Code that copies a `resultShape`,** for example in a middleware, has to keep `requiredBy`. Without it the error says only that a required field has no value.
- **Code that answers a query in place of the database,** for example from a cache, has to return the related document of a required relation, or the read fails.
- **Code that concludes from a required key that the relation is required** is wrong on MongoDB now. Read `nullable` of the relation.
