---
changes:
  - id: pack-declares-no-extension
    summary: |
      An extension whose contract declares a PostgreSQL extension, or any entity whose name is unique across the database, is refused when a command loads the configuration, with `CONTRACT.PACK_CONTRIBUTION_INVALID`. The application declares the extension in its own contract. Remove the declaration from the extension's contract; an extension whose contract space then describes nothing it installs removes the contract space.
    detection:
      glob: "**/*.{ts,mts,prisma}"
      matches: "extension\\(\\s*['\"][\\w-]+['\"]|(?:^|\\n)\\s*extension\\s+[\\w-]+\\s*\\{"
  - id: pgvector-postgis-citext-carry-no-contract-space
    summary: |
      The control descriptors of `@prisma/orm-extension-pgvector`, `@prisma/orm-extension-postgis` and `@prisma/orm-postgres-contrib/citext` have no `contractSpace`. Code that read it gets `undefined`.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs}"
      matches: "(pgvector|postgis|citext)\\w*\\.contractSpace"
---

# An extension declares no PostgreSQL extension

## `pack-declares-no-extension`

A composed extension whose contract declares a PostgreSQL extension now stops every command when the configuration loads:

```text
The extension package "<id>" (version <version>) in your extensions list declares the database extension "<name>" in its contract, but Prisma expects your contract to declare each database extension and an extension package to declare none. Upgrade the package that provides "<id>" to a version that does not declare it, such as the one released with your prisma version, and add `namespace unbound { extension <name> {} }` to your contract, which keeps the extension wherever the search path finds it, as the package did, or `extension <name> {}` to put it in your default namespace.
```

1. Remove the `extension <name> {}` block, or the `extension('<name>', …)` entity, from your extension's contract source, and emit the contract again.
2. If the contract now describes nothing your extension installs in the database (no tables, types or other objects), remove the contract space: delete `contractSpace` from the control descriptor, the contract source and its emitted `contract.json` and `contract.d.ts`, the `migrations/` folder, and the `prisma.config.ts` that emitted them. Keep the codecs, data types, query operations and codec control hooks. pgvector, PostGIS and citext do this.

   Otherwise plan a migration from the old head to the new contract. Because the old head declared the extension and the new one does not, the plan holds a `dropExtension` operation. Remove it from the migration's `operations` in `migration.ts` and run the file with `node`: the application's contract now creates and keeps the extension, and a drop would fail while its columns exist, or remove it from a database that still needs it.
3. Tell your users, in your README and release notes, to declare the extension in their contract, for example `namespace unbound { extension vector {} }` to accept it wherever their connection's search path finds it, or `extension vector {}` for schema `public`. Their columns name your types with no schema, so the extension's schema must be on the search path of the connections that run migrations and queries.

An application that composed the old version keeps a signature row for your space. Once `contract emit` has removed the space's folder, the next `db init`, `db update` or `db migrate` that applies a migration removes the row, and so does a `db sign` in which every space signs; until then the row is harmless.

## `pgvector-postgis-citext-carry-no-contract-space`

Read nothing from the `contractSpace` of these descriptors: there is none. A test or tool that materialised their pinned files under `migrations/<id>/` writes nothing for them now.
