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
   | `@prisma/orm-extension-postgis` | `namespace unbound { extension postgis {} }` |
   | `@prisma/orm-postgres-contrib/citext` | `namespace unbound { extension citext {} }` |

   Write PostGIS and citext inside a namespace block: a top-level block named `postgis` or `citext` hides the package's `postgis.Geometry` or `citext.Citext`, and emit then fails. In a TypeScript contract, return `entities: [extension('vector')]` from the `defineContract` callback, with `extension` (and `unbound`, as `extension('postgis', { namespace: unbound })`) from `@prisma/orm-postgres/contract-builder`.

   The declaration says where the extension is:

   | Declaration | Where |
   | --- | --- |
   | `extension vector {}` | schema `public` |
   | `namespace extensions { extension vector {} }` | schema `extensions` |
   | `namespace unbound { extension vector {} }` | any schema on the connection's search path, except Prisma's own schema `prisma` |

   Pick the one that matches where the extension is in your databases today: run `SELECT e.extname, n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace;`. A column names the type with no schema, so the extension's schema must be on the search path of every connection, the migration connection included. `db verify` does not check that for a named namespace.

2. Run `prisma contract emit`. It removes the package's old folder, `migrations/pgvector/`, `migrations/postgis/` or `migrations/citext/`.
3. If Prisma's migrations own the database, run `prisma migration plan`, then `prisma db migrate`. On a database that already has the extension, the new migration's `CREATE EXTENSION IF NOT EXISTS` is skipped, and the migration removes the package's old signature row. If you adopt the database with `prisma db sign` instead, run it.

No existing migration changes. A new database built by replaying a history that started on a release candidate with one of these packages fails at the first column of the extension's type, because nothing before the new migration creates the extension. Build such a database with `prisma db init`, or add the extension's creation to your first migration.

If `db migrate` rolls back because the extension is in another schema than the declaration says, follow `extension-in-prisma-schema` below with that schema.

## `extension-in-prisma-schema`

On a database whose connecting role is named `prisma`, an extension created with no schema named lands in Prisma's own schema `prisma`. Prisma now refuses that: `db verify`, `db sign` and `db migrate` fail with `extension "vector" is installed in schema "prisma", which is reserved for Prisma's own tables`, and `db migrate` rolls back.

1. Declare the extension in a named namespace, such as `extension vector {}` for `public`. Not `namespace unbound`: Prisma never moves an extension declared there.
2. Run `prisma contract emit`.
3. Move the extension, in one of two ways:
   - `prisma db update`, which reads the database and plans `ALTER EXTENSION "vector" SET SCHEMA "public"`; or
   - `prisma migration plan`, then add `this.setExtensionSchema({ extension: 'vector', schema: 'public' })` to the planned migration's `operations`, run the migration file with `node`, and run `prisma db migrate`.

PostgreSQL refuses to move an extension that cannot be relocated, such as PostGIS; the move then fails with PostgreSQL's error. Drop the extension and create it in the new schema by hand, after backing up the columns that use its types.

## `prisma7-listed-extension-unbound`

Run `prisma contract emit`, then sign or migrate as you do after every Prisma 7 migration. The contract now declares each listed extension, so its storage hash changes.

- A listed extension with no `schema:` is in the unbound namespace: it passes in any schema on the connection's search path, such as Supabase's `extensions`. On a new database whose connecting role is named `prisma`, it would land in Prisma's schema and roll back; give it a `schema:`, such as `extensions = [pg_trgm(schema: "public")]`.
- `extensions = [vector]`, `[postgis]` or `[citext]` no longer needs the package in `prisma.config.ts`. Keep the package for columns of its type, such as `@db.Citext`.
