---
changes:
  - id: mongo-include-alias
    summary: |
      On MongoDB, a middleware, and code that reads the `plan` of a prepared read, can find the related documents of an `include()` under a numbered key, such as `author_2`, in place of the relation's name. This happens only when something else in the document is stored under the relation's name, for example `authorId ObjectId @map("author")` beside the relation `author`. The rows a query returns do not have the numbered key.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bMongoMiddleware\b'
        - '\bresultShape\b'
        - '\bonRow\b'
---

## `mongo-include-alias`

Queries need no change: their rows have the related documents under the relation's name, as before, and now also keep the field that is stored under that name.

This affects only code that reads the plan or the raw documents of a MongoDB query with an include: the plan and rows a middleware gets, for example in `onRow`, or the `plan` of a prepared read, such as `posts.include('author').prepared.all()`. The plan includes the `$lookup` and `$unwind` stages and `resultShape`.

- Where that code looks for the related documents under the relation's name, use the `as` of the `$lookup` stage. The two differ only when the names clash. Then the relation's name holds the stored field: `row.author` is the author's id, and `row.author_2` is the author.
