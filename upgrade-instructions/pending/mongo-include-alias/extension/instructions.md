---
changes:
  - id: mongo-include-alias
    summary: |
      Each element of `includes` in the state that `compileMongoQuery` (exported from `@prisma/orm-family-mongo/orm`) takes has a new required property `alias`: the key the related documents have in a document the pipeline returns. It is not always `relationName`, because a field can be stored under that name.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bcompileMongoQuery\b'
---

## `mongo-include-alias`

This affects only code that calls `compileMongoQuery` with a state whose `includes` is not empty. Collections from `mongoOrm` or `createMongoCollection` set `alias` themselves.

- Add `alias` to each element of `includes`. Use the relation's name when no field and no embed relation of the model, or of one of its variants, is stored under that name and no other include in the state has it. Otherwise use a numbered form, such as `author_2`.
- Where the code finds the related documents in a document the plan returns, or names them in a pipeline stage or in the plan's `resultShape`, by `relationName`, use `alias`.
