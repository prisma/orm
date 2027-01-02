---
changes:
  - id: mongo-required-relation-refuses
    summary: |
      On MongoDB, a contract can have an optional to-one relation (`nullable: true`) over a required key. In a plan's `resultShape`, a document that an include joins through a required relation has `nullable: false` and the new optional member `requiredRelation`, and a read fails with `RUNTIME.DECODE_FAILED` if there is no such document. `MongoIncludeExpr`, which `compileMongoQuery` takes, has the same optional member. The refusal `relationNullability` of the contract builder no longer has the `contradiction` `'declared-optional'`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bcompileMongoQuery\b'
        - '\bresultShape\b'
        - '\bdeclared-optional\b'
---

## `mongo-required-relation-refuses`

- **Code that builds an include by hand** and passes it to `compileMongoQuery` of `@prisma/orm-family-mongo/orm` needs no change: without `requiredRelation`, a to-one include that finds no document reads as `null`, as before. To make the read fail, set `requiredRelation` to what the error names: `{ relation: 'author', keyFields: [{ name: 'authorId', storedName: 'author_id' }], relatedModel: 'User', referencedFields: [{ name: 'id', storedName: '_id' }] }`. `name` is the name in the contract, and `storedName` the one in the stored document.
- **Code that copies a `resultShape`,** for example in a middleware, has to keep `requiredRelation`. Without it the error says only that a required field has no value.
- **Code that answers a query in place of the database,** for example from a cache, has to return the related document of a required relation, or the read fails.
- **Code that concludes from a required key that the relation is required** is wrong on MongoDB now. Read `nullable` of the relation.
- **Code that handles the refusal `relationNullability`** of `buildMongoContractFromDefinition`, in `@prisma/orm-family-mongo/contract-ts` and `@prisma/orm-family-mongo/contract-ts/contract-builder`: its `contradiction` can only be `'declared-required'` now, because an optional relation over a required key is accepted. A `case 'declared-optional':` or a comparison with it no longer compiles. Remove it.
