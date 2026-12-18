---
changes:
  - id: declare-extension-for-pack
    summary: |
      pgvector (`@prisma/orm-extension-pgvector`), PostGIS (`@prisma/orm-extension-postgis`) and citext (`@prisma/orm-postgres-contrib/citext`) no longer declare or create their PostgreSQL extension. The application's contract declares it, in the schema the application chooses. Without the declaration, the first migration that creates a column of the extension's type fails with `type "vector" does not exist` and rolls back.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs}"
      matches: "@prisma/orm-extension-(pgvector|postgis)/control|@prisma/orm-postgres-contrib/citext/control"
  - id: extension-in-prisma-schema
    summary: |
      An extension declared in the unbound namespace, or listed in a Prisma 7 schema with no `schema:`, now fails `db verify`, `db sign` and `db migrate` when it is installed in Prisma's own schema `prisma` (or `prisma_contract`). Declare it in a named namespace, such as `public`, and move it there.
  - id: prisma7-listed-extension-unbound
    summary: |
      A Prisma 7 schema read with `prisma7Schema(...)` declares each extension in its datasource `extensions` list in the application's contract: in the namespace of its `schema:` argument, or in the unbound namespace when it has none, where it used to be `public`. `vector`, `postgis` and `citext` are included, and no longer need their pack composed. The contract's storage hash changes.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs}"
      matches: "prisma7Schema\\("
---

# The application declares its PostgreSQL extensions

## `declare-extension-for-pack`

The pgvector, PostGIS and citext packages bring their types, codecs and query operations. They no longer declare the PostgreSQL extension, and they no longer write a folder under `migrations/`. Your contract declares the extension.

1. Add the declaration for each of these packages your `prisma.config.ts` composes. In PSL:

   | Package | Declaration in `contract.prisma` |
   | --- | --- |
   | `@prisma/orm-extension-pgvector` | `extension vector {}` |
   | `@prisma/orm-extension-postgis` | `extension postgis {}` |
   | `@prisma/orm-postgres-contrib/citext` | `extension citext {}` |

   In a TypeScript contract, return `entities: [extension('vector')]` from the `defineContract` callback, with `extension` (and `unbound`, as `extension('vector', { namespace: unbound })`) from `@prisma/orm-postgres/contract-builder`.

   The declaration says where the extension is:

   | Declaration | Where |
   | --- | --- |
   | `extension vector {}` | schema `public` |
   | `namespace extensions { extension vector {} }` | schema `extensions` |
   | `namespace unbound { extension vector {} }` | any schema on the connection's search path, except Prisma's own schema `prisma` |

   Pick the one that matches where the extension is in your databases today: run `SELECT e.extname, n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace;`. A column names the type with no schema, so the extension's schema must be on the search path of every connection, the migration connection included. `db verify` does not check that for a named namespace.

2. Run `prisma contract emit`. It removes the package's old folder, `migrations/pgvector/`, `migrations/postgis/` or `migrations/citext/`.
3. If Prisma's migrations own the database, run `prisma migration plan`, then `prisma db migrate`. On a database that already has the extension, the new migration's `CREATE EXTENSION IF NOT EXISTS` is skipped, and the migration removes the package's old signature row. If you adopt the database with `prisma db sign` instead, run it.

No existing migration changes.

If `db migrate` rolls back because the extension is in another schema than the declaration says, follow `extension-in-prisma-schema` below with that schema.

## `extension-in-prisma-schema`

On a database whose connecting role is named `prisma`, an extension created with no schema named lands in Prisma's own schema `prisma`. Prisma now refuses that: `db verify`, `db sign` and `db migrate` fail with `extension "vector" is installed in schema "prisma", which is reserved for Prisma's own tables`, and `db migrate` rolls back.

1. Declare the extension in a named namespace, such as `extension vector {}` for `public`. Not `namespace unbound`: Prisma never moves an extension declared there.
2. Run `prisma contract emit`.
3. Move the extension, if PostgreSQL can relocate it, as it can `vector` and `citext`, in one of two ways:
   - `prisma db update`, which reads the database and plans `ALTER EXTENSION "vector" SET SCHEMA "public"`; or
   - `prisma migration plan`, then add `this.setExtensionSchema({ extension: 'vector', schema: 'public' })` to the planned migration's `operations`, run the migration file with `node`, and run `prisma db migrate`.

PostgreSQL cannot relocate PostGIS, so do not plan a move for it. It can only be reinstalled: `DROP EXTENSION postgis CASCADE` drops every column of its types, with their data, before `CREATE EXTENSION postgis WITH SCHEMA public` can run. Save those tables' data first, for example with `pg_dump`, and restore it after the extension is recreated.

## `prisma7-listed-extension-unbound`

Run `prisma contract emit`, then sign or migrate as you do after every Prisma 7 migration. The contract now declares each listed extension, so its storage hash changes.

- A listed extension with no `schema:` is in the unbound namespace: it passes in any schema on the connection's search path, such as Supabase's `extensions`. On a new database whose connecting role is named `prisma`, it would land in Prisma's schema and roll back; give it a `schema:`, such as `extensions = [pg_trgm(schema: "public")]`.
- `extensions = [vector]`, `[postgis]` or `[citext]` no longer needs the package in `prisma.config.ts`. Keep the package for columns of its type, such as `@db.Citext`.
