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

1. Add the declaration for each of these packages your `prisma.config.ts` composes. The packages used to declare the extension in the unbound namespace, which accepts it in any schema on the connection's search path. Declare it the same way to keep today's behaviour; this also fits databases that keep it in different schemas, such as `public` locally and `extensions` on Supabase:

   | Package | Declaration in `contract.prisma` |
   | --- | --- |
   | `@prisma/orm-extension-pgvector` | `namespace unbound { extension vector {} }` |
   | `@prisma/orm-extension-postgis` | `namespace unbound { extension postgis {} }` |
   | `@prisma/orm-postgres-contrib/citext` | `namespace unbound { extension citext {} }` |

   In a TypeScript contract, list `extension('vector', { namespace: unbound })` in `entities`, with `extension` and `unbound` from `@prisma/orm-postgres/contract-builder`.

   With `namespace unbound`, PostgreSQL creates the extension on a new database in the first schema on the search path. If your database role is named `prisma`, that is Prisma's own schema `prisma`, which Prisma refuses, and the command rolls back; such a project names a schema, as below.

   The other placements are for a project that wants every database to have the extension in one schema, and moves it there where it is elsewhere (see `extension-in-prisma-schema` for the move):

   | Declaration | Where |
   | --- | --- |
   | `extension vector {}` (TypeScript: `extension('vector')`) | schema `public` |
   | `namespace extensions { extension vector {} }` (TypeScript: `extension('vector', { namespace: 'extensions' })`) | schema `extensions` |

   A named schema such as `extensions` works when it is already on the search path of the connections that run migrations and queries, as Supabase's `extensions` is. Otherwise a migration that creates a column of the extension's type fails with `type "vector" does not exist`; declare the extension at the top level (`public`) instead. To see where the extension is today, run `SELECT e.extname, n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace;`.

2. Run `prisma contract emit`. It removes the package's old folder, `migrations/pgvector/`, `migrations/postgis/` or `migrations/citext/`.
3. If Prisma's migrations own the database, run `prisma migration plan`, then `prisma db migrate`. On a database that already has the extension, the new migration's `CREATE EXTENSION IF NOT EXISTS` is skipped, and the migration removes the package's old signature row. Keep `migrations/snapshots/`: the package's old contract there is how Prisma recognises that row as one it may remove. If you adopt the database with `prisma db sign` instead, run it.

   If you upgrade from a release before `8.0.0-rc.29` without having deployed `8.0.0-rc.29`'s upgrade to the database (`prisma db sign --no-advance-ref`, then `prisma db migrate`), the database still holds the package's signature row at the hash it had before `8.0.0-rc.29`, and the `8.0.0-rc.29` upgrade renamed that contract's folder under `migrations/snapshots/`. Prisma then cannot recognise the row: `db init` and `db update` refuse it, and `db verify` reports it, with steps to fix it. Deploy `8.0.0-rc.29`'s upgrade first, as its upgrade instructions describe, including what they say about databases with pending migrations: `prisma db sign --no-advance-ref`, then `prisma db migrate`. The sign moves every signature row, the application's included, to its renamed hash. Only when your own contract has no unbound namespace, so that its hash did not change in `8.0.0-rc.29`, can you instead restore the package's old folder from version control (`git log --diff-filter=D -- migrations/snapshots/<old hash>` finds the commit that removed it); the next `db migrate` that applies a migration, or `db sign`, then removes the row.

No existing migration changes.

If `db migrate` rolls back because the extension is in another schema than the declaration says, follow `extension-in-prisma-schema` below with that schema.

## `extension-in-prisma-schema`

On a database whose connecting role is named `prisma`, an extension created with no schema named lands in Prisma's own schema `prisma`. Prisma now refuses that: `db verify`, `db sign` and `db migrate` fail with `extension "vector" is installed in schema "prisma", which is reserved for Prisma's own tables`, and `db migrate` rolls back.

1. Declare the extension outside `namespace unbound`, for example `extension vector {}` for schema `public`. Prisma never moves an extension declared in `namespace unbound`.
2. Run `prisma contract emit`.
3. Move the extension, if PostgreSQL can relocate it, as it can `vector` and `citext`, in one of two ways:
   - `prisma db update`, which reads the database and plans `ALTER EXTENSION "vector" SET SCHEMA "public"`; or
   - `prisma migration plan`, then add `this.setExtensionSchema({ extension: 'vector', schema: 'public' })` to the planned migration's `operations`, run the migration file with `node`, and run `prisma db migrate`.

PostgreSQL cannot relocate PostGIS, so do not plan a move for it. It can only be reinstalled: `DROP EXTENSION postgis CASCADE` drops every column of its types, with their data, before `CREATE EXTENSION postgis WITH SCHEMA public` can run. Save those tables' data first, for example with `pg_dump`, and restore it after the extension is recreated.

## `prisma7-listed-extension-unbound`

Run `prisma contract emit`, then sign or migrate as you do after every Prisma 7 migration. The contract now declares each listed extension, so its storage hash changes.

- A listed extension with no `schema:` is in the unbound namespace: it passes in any schema on the connection's search path, such as Supabase's `extensions`. On a new database whose connecting role is named `prisma`, it would land in Prisma's schema and roll back; give it a `schema:`, such as `extensions = [pg_trgm(schema: "public")]`.
- `extensions = [vector]`, `[postgis]` or `[citext]` no longer needs the package in `prisma.config.ts`. Keep the package for columns of its type, such as `@db.Citext`.
