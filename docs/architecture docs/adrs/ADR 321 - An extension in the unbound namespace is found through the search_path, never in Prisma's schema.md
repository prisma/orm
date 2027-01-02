---
type: ADR
title: "An extension in the unbound namespace is found through the search_path, never in Prisma's schema"
description: "A PostgreSQL extension that a contract declares in `namespace unbound` may be in any schema on the connection's search path. Prisma creates it without naming a schema and never moves it. If it is in a schema reserved for Prisma's own tables, `prisma` or `prisma_contract`, verification fails and advises declaring it in a named schema. Without a namespace, a declaration means `public`."
x-belongs-to: "/design/subjects/data-contract.md"
x-concerns:
  - "/design/subjects/migrations.md"
---

# ADR 321 — An extension in the unbound namespace is found through the search_path, never in Prisma's schema

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Data contract](../../design/subjects/data-contract.md). <!-- recall -->

**Status:** Accepted
**Date:** 2026-11-06
**Amends:** [ADR 312 — A Postgres extension is a contract entity, and db sign refuses a space with unmet invariants](ADR%20312%20-%20A%20Postgres%20extension%20is%20a%20contract%20entity%2C%20and%20db%20sign%20refuses%20a%20space%20with%20unmet%20invariants.md), decisions 1 and 2

## At a glance

A Supabase database installs every extension in a schema named `extensions`, and connects its `postgres` role with that schema on the search path:

```sql
SELECT e.extname, n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace;
--  extname | nspname
--  vector  | extensions

SHOW search_path;
--  "$user", public, extensions
```

An application that wants `vector` wherever the connection finds it declares it in the `unbound` namespace:

```prisma
namespace unbound {
  extension vector {}
}
```

It adopts this database with the usual two commands:

```bash
prisma contract emit
prisma db sign --db "$DATABASE_URL"
```

`db sign` accepts `vector` in `extensions`, because a reference to `vector` that names no schema finds it on this connection. It refuses `vector` in schema `prisma`, which is reserved for Prisma's own tables, with advice to declare the extension in a named namespace.

## Decision

1. **A contract may declare an extension in the unbound namespace.** It means "wherever this connection finds it". A top-level `extension` declaration still means schema `public`, and one in `namespace extensions { … }` means schema `extensions`.
2. **Postgres checks an unbound extension against the search path.** The extension passes verification when its schema is on the connection's search path, as `current_schemas(true)` reports it. Otherwise it fails, and the message names the extension's schema and the search path. Offline planning has no connection and no search path, so it accepts an unbound extension wherever the contract it plans from puts it. When the contract it plans from declares the extension in the unbound namespace and the new contract names a schema, `public` included, the extension may be in any schema on the search path, so the planner plans `ALTER EXTENSION … SET SCHEMA` to the named schema. The operation's postcheck checks that the extension is in that schema, so the runner skips the move when it is already there.
3. **Postgres installs an unbound extension without naming a schema, and never moves it.** The planner plans `CREATE EXTENSION IF NOT EXISTS "vector"` with no `WITH SCHEMA`, so PostgreSQL creates it in the connection's current schema, unless the extension's control file names a schema of its own. The planner never plans `ALTER EXTENSION … SET SCHEMA` for an unbound extension. Which schema it belongs in is the user's choice, so a failed check comes with advice instead.
4. **An unbound extension in a reserved schema fails verification.** The schemas Prisma keeps its own tables in, `prisma` and the release candidates' `prisma_contract`, hold none of a project's objects ([ADR 338](ADR%20338%20-%20Names%20Prisma%20puts%20in%20a%20database%20or%20a%20query%20begin%20with%20prisma.md)). An extension found there fails verification even when the schema is on the search path, and the planner refuses to leave it there. The advice is to declare the extension in a named namespace, such as `public`, and move it with `prisma db update` or `setExtensionSchema` in the planned migration. An extension PostgreSQL cannot relocate, such as PostGIS, cannot be moved: it is reinstalled with `DROP EXTENSION … CASCADE`, which drops every column of its types, so their data is saved first. A contract cannot name a reserved schema as a namespace, so only the unbound form can end up there.

## What an extension's users depend on

pgvector, PostGIS and citext refer to their extension's objects without naming a schema. A pgvector column's type is `vector`, not `public.vector`. Its distance query is `embedding <=> $1`. A PostGIS value is cast with `::geometry`.

PostgreSQL resolves a name that has no schema by searching the schemas on the connection's search path, in order. So these columns and queries work on any connection whose search path includes the schema that holds the extension. Which schema that is does not matter.

A declaration in the unbound namespace checks that same requirement. A declaration in a named namespace checks a different one: that the extension is in that schema. It is the right choice for a project that wants every database to have the same placement, and then the connection's search path must include that schema, which verification does not check.

## Why never Prisma's schema

An unbound extension is created in the connection's current schema: the first schema on the search path that exists. With the default search path `"$user", public`, that is a schema named after the connecting role when one exists. For a role named `prisma`, which hosts such as Supabase recommend for Prisma, it is Prisma's own schema `prisma`, which every command creates before it applies the application's migrations ([ADR 339](ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma's%20own%20tables.md)). Without this decision, a new database on such a role gets `vector` in `prisma`, and verification accepts it because `prisma` is on the search path. The extension is then mixed with Prisma's tables, and an upgrade that rebuilds Prisma's schema would take it along.

The check runs wherever verification does: `db verify`, `db sign`, and the runner's check of the application's space inside the apply's transaction. So on a new database the apply rolls back before anything is committed, and the message says what to change.

## The unbound namespace means "the connection decides"

The framework reserves one namespace, the unbound namespace ([ADR 223](ADR%20223%20-%20Target-owned%20default%20namespace.md)), for storage whose location the target settles when it connects, rather than when the contract is written. A target renders a reference to an entity in it without a namespace qualifier. Each target, and within a target each entity kind, settles the location in the way that matches how the database resolves a name with no qualifier:

| Target and entity kind | Where an entity in the unbound namespace is |
| --- | --- |
| Postgres table | the connection's current schema, where an unqualified `CREATE` puts it |
| Postgres role | nowhere: roles belong to the whole cluster, so they are always declared in the unbound namespace |
| Postgres extension | any schema on the connection's search path except a reserved one, where an unqualified type or operator name is found |
| MongoDB collection | the database the connection is bound to |
| MySQL table | the database the connection is bound to |

The Postgres extension row differs from the table row because an extension's objects are found by lookup, and a lookup searches the whole search path. A table is checked where it would be created, which is one schema. What "on this connection" means for an extension is Postgres code, in the Postgres target.

## Consequences

- A database whose extension sits in `public` passes, because `public` is on the default search path.
- A runtime connection whose search path lacks the extension's schema fails at query time. Sign and verify check only the connection they use.
- The Prisma 7 reader declares a listed extension that names no schema in the unbound namespace ([ADR 312](ADR%20312%20-%20A%20Postgres%20extension%20is%20a%20contract%20entity%2C%20and%20db%20sign%20refuses%20a%20space%20with%20unmet%20invariants.md)), so on a new database whose connecting role is named `prisma`, such an extension rolls back with the reserved-schema advice. The user names a schema for it.
- A project that already has an unbound extension in `prisma` fails its next `db migrate` before commit. It declares the extension in a named namespace and moves it with `db update` or a planned `setExtensionSchema`.
- `contract infer` writes each installed extension in the schema it is installed in, because it describes the database as it is.

## Alternatives considered

- **Unbound means `public`.** It would refuse a Supabase database, where the columns work, and accept a database with the extension in `public` and `public` missing from the search path, where the columns fail.
- **A Postgres-only "on the search path" flag on the extension entity.** It would be a second way to say where an entity lives, beside its namespace, and it would mean nothing to other targets. The unbound namespace already carries that meaning.
- **Create an unbound extension in `public` explicitly.** Planning would then pick a schema the declaration said nothing about, and a database whose search path does not start with `public` would get a placement no connection expects.
- **Refuse to create user objects in `prisma` only when planning.** An existing database that already has the extension there would pass verification, and the mix of Prisma's tables and the project's objects would stay.
