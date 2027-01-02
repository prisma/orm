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

[^POS-46342]: **POS-46342.** No part of Prisma ORM may create, manage or connect to a shadow database, a temporary second database in which migrations are tried out. *Applies to:* Every command and every target. Users may run `db migrate` against a copy of a database that they have made themselves.

Use this instead:

| You want to know | Use |
| --- | --- |
| What has to change | `migration plan`, which compares two contracts and needs no database[^POS-74183] |
| Whether the migration files agree with each other | `migration check`, which reads only files[^POS-74183] |
| Whether a database has drifted | `db verify`, which compares it with the contract |
| What a deploy will do | `db migrate --dry-run`, which reads the target database and runs no operation[^POS-35483] ([Changing a database](../../design/subjects/migrations/changing-a-database.md#what-a-dry-run-shows)) |

[^POS-74183]: **POS-74183.** `migration plan` and `migration check` must work from files alone, and never connect to a database. *Applies to:* Every target.
[^POS-35483]: **POS-35483.** `db migrate --dry-run` must write nothing, take none of the locks that the run takes, and read only Prisma's own tables, so that a role that may read nothing else can run it. *Applies to:* Every target.

## Why

A tool that keeps only SQL scripts can't tell from a script what schema it leads to. So it runs all scripts in a shadow database and looks at the result. Prisma 7 did this in `migrate dev`, so users needed a second database, the right to create one, and the same extensions and versions in it.

A Prisma 8 migration names the contract it starts from and the contract it leads to ([ADR 001](ADR%20001%20-%20Migrations%20as%20Edges.md)), and both are files in the repository. So the schema it leads to is known without running it.

## Consequences

- Before a migration is applied, Prisma ORM can't tell whether an operation will fail on the real data. `db migrate` finds that out as it runs: it checks before and after each operation, and compares the result with the contract.[^POS-49675]
- To try a migration earlier, run `db migrate` against a copy of the database that you made yourself.[^POS-46342] A preflight service would do this for users ([ADR 365](ADR%20365%20-%20The%20CLI%20and%20Prisma%20ORM%20provide%20no%20preflight%20service.md)).
- No condition for reopening this decision is recorded.

[^POS-49675]: **POS-49675.** `db migrate` must run the checks of each operation before and after it, and compare the schema with the last `to`-contract after the operations. *Applies to:* Every migration on every target. An operation whose postchecks all pass beforehand is skipped, and one without a postcheck never is. On MongoDB, it is skipped only once the listed indexes that it creates are finished, because MongoDB lists them before that, against POS-61871. One exception, on MongoDB only: a `dropIndex` is also skipped if the index that it names is no longer there with its old definition, and the next operation of the same migration that creates, drops or renames the collection, or creates or drops an index of that name on it, is a `createIndex` of that name whose postcheck holds. It holds because a collection can't have two indexes of one name. It applies to no other operation. The schema is compared once for a contract space, after its last migration, and not for the Prisma contract space, because introspection hides its tables.

## Alternatives considered

**Run each migration in a shadow database before the deploy, with a command `migration preflight`.** It would catch some mistakes in hand-written operations. But every user would again need the second database, and without the real data in it, a success there says little about the deploy.
