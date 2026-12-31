---
type: ADR
title: "Prisma ORM does not use a shadow database"
description: "No part of Prisma ORM creates, manages or connects to a temporary second database to try migrations out, because each migration names the contracts that it starts and ends at. Use `migration plan` to see what has to change, `migration check` to check the files, `db verify` to find drift, and `db migrate --dry-run` to preview a deploy."
x-presents: [POS-46342, POS-74183]
x-belongs-to: "/design/subjects/migrations.md"
x-concerns:
  - "/design/subjects/declined-features.md"
---

# ADR 364 — Prisma ORM does not use a shadow database

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Migrations](../../design/subjects/migrations.md). <!-- recall -->

**Status:** Accepted

## Decision

Prisma ORM does not use a shadow database, and no part of it creates one, manages one or connects to one.[^POS-46342] A shadow database is a temporary second database that a migration tool sets up, to run migrations in it and learn what they do.

[^POS-46342]: **POS-46342.** No part of Prisma ORM may create, manage or connect to a shadow database, a temporary second database in which migrations are tried out. *Scope:* Every command, and the planning, checking and running of migrations on every target. A service that tries out migrations before a deploy, which an extension or the support for a database may provide, decides itself in which database it does so. Users may also run `db migrate` against a copy of a database that they have made themselves.

Use this instead:

| You want to know | Use |
| --- | --- |
| What has to change | `migration plan`, which compares two contracts and needs no database[^POS-74183] |
| Whether the migration files agree with each other | `migration check`, which reads only files[^POS-74183] |
| Whether a database has drifted | `db verify`, which compares it with the contract[^POS-124465] |
| What a deploy will do | `db migrate --dry-run`, which reads the target database and runs no operation[^POS-35483] ([Checking a migration before the deploy](../../design/subjects/migrations/previewing.md#db-migrate---dry-run-lists-the-migrations-that-the-deploy-will-run)) |

[^POS-74183]: **POS-74183.** `migration plan` and `migration check` must work from files alone, and never connect to a database. *Scope:* Every target.
[^POS-124465]: **POS-124465.** To find a change that somebody made to a table by hand, a team has to run `db verify`. *Scope:* Every target. The client compares only the contract signature, which such a change doesn't touch.
[^POS-35483]: **POS-35483.** `db migrate --dry-run` must write nothing, take none of the locks that the run takes, and read only Prisma's own tables, so that a role that may read nothing else can run it. *Scope:* Every target.

## Why

A tool that keeps only SQL scripts can't tell from a script what schema it leads to. So it runs all scripts in a shadow database and looks at the result. Prisma 7 did this in `migrate dev`, so users needed a second database, the right to create one, and the same extensions and versions in it.

A Prisma 8 migration names the contract it starts from and the contract it leads to ([ADR 001](ADR%20001%20-%20Migrations%20as%20Edges.md)), and both are files in the repository. So the schema it leads to is known without running it.

## Consequences

- Before a migration runs, Prisma ORM can't tell whether an operation will fail on the real data. `db migrate` finds that out as it runs: it checks before and after each operation, and compares the result with the contract.[^POS-49675]
- To try a migration earlier, run `db migrate` against a copy of the database that you made yourself.[^POS-46342] A preflight service would do this for users ([ADR 365](ADR%20365%20-%20The%20CLI%20and%20Prisma%20ORM%20provide%20no%20preflight%20service.md)).
- No condition for reopening this decision is recorded.

[^POS-49675]: **POS-49675.** `db migrate` must run the checks of each operation before and after it, and compare the schema with the last `to`-contract after the operations. *Scope:* Every migration on every target. An operation whose postchecks all pass beforehand is skipped, and one without a postcheck never is. The schema is compared once for a contract space, after its last migration, and not for the Prisma contract space, because introspection hides its tables.

## Alternatives considered

**Run each migration in a shadow database before the deploy, with a command `migration preflight`.** It would catch some mistakes in hand-written operations. But every user would again need the second database, and without the real data in it, a success there says little about the deploy.
