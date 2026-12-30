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

If the application now stops at start-up or at `prisma contract emit` with `CONTRACT.PACK_CONTRIBUTION_INVALID`, the message names the packages and the reason. These used to replace each other without an error, or to stop on a less helpful error:

- two packages provide an operation with one name for one codec;
- an extension provides an operation named like a built-in function or field method, or like an aggregate or query operation a SQL target has in 8.0 (`eq`, `and`, `like`, `count`, `ilike`, `fullTextMatches` and the others the message names). A name the target adds after 8.0 is not refused for its name. An aggregate the target adds later gives way: the extension's query operation keeps the name in `fns`. A query operation the target adds later is refused if it reaches a codec the extension's operation of that name also reaches, which the first item covers; on different codecs both are kept, and `fns.<name>` chooses by the codec of its first argument, and when the first argument is a plain value or has a codec neither applies to, it calls the extension's operation if exactly one extension provides the name, and raises `RUNTIME.ARGUMENT_INVALID` if more than one does;
- a package provides an operation named like a member every JavaScript object or promise has, such as `toString`, `valueOf` or `then`;
- two packages provide an operation of one name that `fns` has no codec to choose between: both for list fields, or one without a field to apply to;
- an extension's aggregate has the name of a query operation, its own or another package's;
- two packages provide overloads of one aggregate operation for one codec.

Compose only one of the packages, or upgrade the extension to a version that renames its operation.

On a contract without query operations, such as every SQLite, MySQL and MariaDB contract, a misspelt `fns` function or field method now fails to compile where it used to type as `never`. Correct the name.
