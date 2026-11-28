---
changes:
  - id: remove-paradedb-extension
    summary: |
      `@prisma/orm-extension-paradedb` is no longer published. Its last version is the last `8.0.0-rc.N`, and it accepts the other Prisma packages only at exactly that release candidate, so it cannot be installed beside a later release. An application that lists it removes it: the dependency from `package.json`, the pack from `extensions` in `prisma.config.ts` and in the contract, its imports, and the `bm25` indexes, which no other package provides.
    detection:
      glob: "**/*.{json,ts,mts,cts,js,mjs,cjs}"
      matches:
        - '@prisma/orm-extension-paradedb'
---

# `@prisma/orm-extension-paradedb` is no longer published

## `remove-paradedb-extension`

The ParadeDB extension pack, which added the `bm25` index type for ParadeDB's `pg_search`, is no longer published. Its last version is the last `8.0.0-rc.N` release candidate. That version names every other Prisma package it uses as a peer at exactly its own version, so a package manager refuses it, or warns, next to any later release. Do not try to install a newer version of it: none exists.

In each file the detection matches:

1. In `package.json`, remove `@prisma/orm-extension-paradedb`.
2. In `prisma.config.ts`, remove the import of `@prisma/orm-extension-paradedb/control` and remove the pack from `extensions`.
3. In the contract, remove the import of `@prisma/orm-extension-paradedb/pack`, remove `paradedb` from `extensions`, and remove every index with `type: 'bm25'`. No other package registers the `bm25` index type, so a contract that keeps one does not emit.
4. Run `prisma contract emit`.

The database still holds the `pg_search` extension and the BM25 indexes. Before you run `prisma db update` or apply a planned migration, read the plan, because the contract no longer lists them.
