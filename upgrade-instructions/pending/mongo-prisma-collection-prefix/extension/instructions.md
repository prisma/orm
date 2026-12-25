---
changes:
  - id: mongo-extension-prisma-collection-prefix
    summary: |
      On MongoDB, the contract of an extension may no longer declare a collection whose name begins with `prisma_`, because those names are Prisma's own. A project that uses such an extension is refused with "takes a name reserved for Prisma's own collections".
    detection:
      glob: "**/*.{prisma,ts,mts,cts}"
      matches:
        - '@@map\(\s*(?:name:\s*)?"prisma_(?!swap_)'
        - '\bcollection:\s*[''"]prisma_(?!swap_)'
---

## `mongo-extension-prisma-collection-prefix`

This applies only to an extension with a MongoDB contract of its own that stores a model in a collection whose name begins with `prisma_`.

1. In the extension's contract source, map the model to another name, preferably one that begins with the extension's name, such as `@@map("audit_locks")`. Run `prisma contract emit`.
2. Run `prisma migration plan --name rename-locks` in the extension's project. The plan has one operation that renames the collection, with its documents and indexes. Keep the extension's earlier migrations: a database that has run them needs the new one to follow.
3. Publish a new version with the new contract, the new migration and the new head ref. Projects that install it rename the collection with their next `prisma db migrate` or `prisma db update`.

Tell your users that `prisma db init` cannot set up a new database with the new version: it applies the extension's whole history and allows only operations that add, and a rename is not one. They use `prisma db update` or `prisma db migrate` for a new database.
