---
type: ADR
title: "Names Prisma puts in a database or a query begin with `prisma`"
description: "What Prisma stores for itself in a user's database is in the schema `prisma` on PostgreSQL, and is named `prisma_<what it is>` elsewhere. If a user's object is in the way, the command stops and changes nothing. Names of locks are exempt. Aliases in generated queries are meant to follow the rule. Prisma 8 leaves the table `_prisma_migrations` of Prisma 7 alone."
x-belongs-to: "/design/subjects/migrations.md"
x-concerns:
  - "/design/subjects/queries.md"
---

# ADR 338 — Names Prisma puts in a database or a query begin with `prisma`

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Migrations](../../design/subjects/migrations.md). <!-- recall -->

**Status:** Accepted
**Date:** 2026-11-26
**Domain:** Adapters & Targets, Migration System

## At a glance

A PostgreSQL database that Prisma 8 manages has one schema that is not the user's:

```text
postgres=# \dn
   Name   |  Owner
----------+----------
 prisma   | app
 public   | app
```

Everything Prisma keeps for itself is inside it: `prisma.signatures`, `prisma.config`, `prisma.ledger` and `prisma.contract`. On a database without schemas the same things are tables named `prisma_signatures`, `prisma_config` and `prisma_ledger`, beside the user's own. A user who finds one of these knows from the name that Prisma maintains it.

## Decision

Anything a target stores in a user's database for Prisma, and any name Prisma invents inside a query, begins with `prisma`: a schema is named `prisma`, and any other object is named `prisma_<what it is>`. That covers a table, a schema, a collection, an enum, a role, a temporary name used while a migration runs, and a column alias in a generated query. The spelling is the same on every target, so a team that uses more than one database, the documentation, the error messages and Prisma Studio all meet one set of names.

The name says whose the object is. It does not say "do not look": the record of which contract a database was signed with is worth a user's reading. Prisma changes these objects through its own migrations, so a user does not edit them by hand.

A target chooses its own names under this rule, because the target also writes the queries against them. The framework fixes one name only, the id of the contract space for Prisma's own tables, which is `_prisma` on every target ([ADR 339](ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma%27s%20own%20tables.md)). That id is not a database object: it is the value of a `space` column and a name in messages, so the rule for database names does not apply to it. It begins with an underscore so that it cannot equal any extension's space name, which must begin with a letter.

Lock names are outside the rule. `prisma_8.contract.marker` on PostgreSQL and `prisma_marker_<hash>` on MySQL are not objects in a namespace the user shares, and an earlier release that is still running during a deploy must take the same lock.

## Why

These names share a namespace with the user's own. The rule has to make two things true: the user can tell Prisma's objects from theirs, and a collision with a user's object cannot do harm.

The tool's own name does the first. It is how most tools name theirs: Django's `django_migrations`, Knex's `knex_migrations`, Flyway's `flyway_schema_history`, Kysely's `kysely_migration`, Alembic's `alembic_version`, Drizzle's schema `drizzle` on PostgreSQL. A leading underscore would add only "private", which is the wrong message for tables users are told to read, and it would make the names differ from the convention users meet everywhere else.

The second is a property of the migrations, not of the name. A user's own schema named `prisma`, or table named `prisma_config`, is unlikely but possible. Prisma refuses to share its namespace with a user's objects:

- The first migration of Prisma's own tables on each target checks what it finds before it adopts it. On PostgreSQL, a schema `prisma` counts as Prisma's once it has Prisma's `signatures` table, with the columns every release reads; until then, a schema `prisma` that holds anything besides the tables the first migration creates stops the command. The message names each object, read from the catalogue so a role's privileges cannot hide one, and nothing changes. An empty `prisma` on which the migrating role may create objects (`USAGE` and `CREATE`) is used as it is.
- A user's contract may not place a PostgreSQL namespace in the schema `prisma` or `prisma_contract`: planning it, and applying a migration to it, are refused. (`db sign` and `db verify` do not check this; for either to accept such a contract, the project would already have created its own tables inside Prisma's schema by hand.)
- On MongoDB, every collection name that begins with `prisma_` is Prisma's, also one that no release uses yet, so that a later release can take it. A contract of the application or an extension may not declare one: planning it, and running a migration to it, are refused. `db sign` and `db verify` do not check this, so a project that has such a collection can sign its database, map the model to another name, and let Prisma rename the collection. That works only for an ordinary collection whose control policy is `managed`. Prisma doesn't rename a time-series collection or one with another control policy. And no command sees `prisma_signatures`, `prisma_config`, `prisma_ledger`, `_prisma_migrations` and a collection with Prisma's mark when it reads the database. For all of these, the refusal gives the steps. Names that begin with `prisma_swap_` are the exception, because the planner tells a project to declare them for a time, to move two collections whose names trade places. The name alone does not make a collection Prisma's: how a release knows one that a later release added is in [ADR 339](ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma%27s%20own%20tables.md). SQLite, MySQL and MariaDB reserve only the exact names of their tables.

So a collision costs the user one rename of their object, never data.

Prisma's own tables need nothing from the user for any role or search path. Prisma's SQL names their schema, so they work the same for a connection whose role is named `prisma`, although PostgreSQL's default search path, `"$user", public`, puts the schema `prisma` first for that role once it exists.

The rule has to be settled before `8.0.0`. A name in a user's database cannot change within a major version without a migration of that database, and the compatibility policy allows Prisma's own tables only additions within a major.

## The names of the release candidates

The release candidates of Prisma 8 are published and keep the names they had. A database one of them set up is moved to these names by the first command of `8.0.0` that changes it ([ADR 339](ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma%27s%20own%20tables.md)).

| Where | Release candidates | From `8.0.0` |
| --- | --- | --- |
| PostgreSQL schema | `prisma_contract`, holding `marker`, `ledger`, `contract` | `prisma`, holding `signatures`, `config`, `ledger`, `contract` |
| SQLite, MySQL and MariaDB tables | `_prisma_marker`, `_prisma_ledger` | `prisma_signatures`, `prisma_config`, `prisma_ledger` |
| MongoDB collection | `_prisma_migrations` | `prisma_signatures`, `prisma_config`, `prisma_ledger` |
| Temporary names while a migration swaps enum values or storage names | `prisma_swap`, `prisma_swap_<name>` | unchanged; nothing is stored, except that on MongoDB a project declares a collection `prisma_swap_<name>` for a time, which holds its documents |
| Column aliases in queries the ORM client generates | `__prisma_distinct_rn`, `__prisma_page_rn`, `__prisma_aggregate`, `__prisma_parent_key_…`, `__prisma_polymorphic_discriminator`, `__prisma_combine__…` | `prisma_…`; they are never stored and never seen by a user |

PostgreSQL, SQLite, MySQL, MariaDB and MongoDB follow this table. The query aliases do not yet: the six column aliases it lists still begin `__prisma_`, and they move to `prisma_…` in the same change that refuses a user's stored name beginning `prisma_`, so a user's column can never collide with one. The ORM client's other generated names do not follow the rule either: its subquery aliases, such as `posts__rows`, `posts__distinct` and `posts__ranked`, and its order and placeholder columns, `__order_<n>`, `<relation>__order_<n>` and `__row`.

## Prisma 7's `_prisma_migrations` table

A user who moves a database from Prisma 7 may still have its `_prisma_migrations` table. Prisma 8 does not own it: the PostgreSQL, SQLite, MySQL and MariaDB adapters treat it as another tool's bookkeeping and leave it alone when they read the database. A read that is given the user's contract shows the table when the contract declares it; `db schema`, which reads without a contract, never shows it ([ADR 267](ADR%20267%20-%20A%20table%20may%20hold%20columns%20its%20model%20does%20not%20map.md)). No name under this rule is `_prisma_migrations`, so the two never meet.

## Alternatives considered

- **A leading underscore: `_prisma` as the schema, `_prisma_` as the table prefix.** Prisma 7 used it, and it is a common sign for "internal". Rejected: the tool's name already says whose the objects are, the underscore adds only "private" to tables users are told to read, and it departs from the convention most tools follow. Its one gain, a lower chance of a collision, matters little when a collision stops safely.
- **The schema without an underscore on PostgreSQL, the prefix with one elsewhere**, so the underscore appears only where Prisma's tables sit beside the user's. Rejected: two spellings for the same things across targets, in every document, message and tool that names them.
- **Two underscores.** Rejected: it adds nothing once the rule is stated.
- **Relying on the rule that a contract space's name begins with a letter** to keep the space id out of the user's repository. Rejected as an argument for any database name: that is a check on names, and a structural property must not depend on a check on names.
- **On MongoDB, reserving only the names of the collections that exist.** Rejected: a later release that takes a new name would then refuse the contract of a project that already uses it, within a major version.
