---
changes:
  - id: query-operations-by-codec
    summary: |
      An emitted `contract.d.ts` now joins the query operations of the target and each extension with `|`, one record for each package, where it joined them with `&`. Run `prisma contract emit` again so the file has the new form. A file emitted earlier keeps compiling while no two packages give an operation one name, which was the only case it supported. Migration snapshots need no change.
    detection:
      glob: "**/contract.d.ts"
      matches:
        - 'export type QueryOperationTypes =[^;]*&'
---

# Query operations are kept by name and codec

## `query-operations-by-codec`

Two packages may now each provide a query operation with one name, when the two apply to different column types. A field method such as `post.embedding.distance(...)` calls the one for the field's own codec, and `fns.distance(...)` calls the one for the codec of its first argument.

Emit the contract again with `prisma contract emit` in each project the detection matches. The line

```ts
export type QueryOperationTypes = PgTargetQueryOps<CodecTypes> & PgVectorQueryOperationTypes<CodecTypes>;
```

becomes

```ts
export type QueryOperationTypes = PgTargetQueryOps<CodecTypes> | PgVectorQueryOperationTypes<CodecTypes>;
```

If the application now stops at start-up or at `prisma contract emit` with `CONTRACT.PACK_CONTRIBUTION_INVALID`, two of its packages provide an operation with one name for one codec, or an extension provides an operation named like a built-in function, field method or aggregate (`eq`, `and`, `like`, `count` and the others the message names), or an extension's aggregate has the name of another package's operation, or two packages provide overloads of one aggregate operation for one codec. These used to replace each other without an error. The message names both packages: compose only one of them, or upgrade the extension to a version that renames its operation.
