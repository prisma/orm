---
type: ADR
title: "Prisma ORM does not use a shadow database"
description: "No part of Prisma ORM creates, manages or connects to a temporary second database to try migrations out, because each migration names the contracts that it starts and ends at. Use `migration plan` to see what has to change, `migration check` to check the files, `db verify` to find drift, and `db migrate --dry-run` to preview a deploy."
x-belongs-to: "/design/subjects/migrations.md"
x-concerns:
  - "/design/subjects/declined-features.md"
---

# ADR 364 — Prisma ORM does not use a shadow database

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Migrations](../../design/subjects/migrations.md). <!-- recall -->

**Status:** Accepted

## Decision

Prisma ORM does not use a shadow database, and no part of it creates one, manages one or connects to one. A shadow database is a temporary second database that a migration tool sets up, to run migrations in it and learn what they do.

Use this instead:

| You want to know | Use |
| --- | --- |
| What has to change | `migration plan`, which compares two contracts and needs no database |
| Whether the migration files agree with each other | `migration check`, which reads only files |
| Whether a database has drifted | `db verify`, which compares it with the contract |
| What a deploy will do | `db migrate --dry-run`, which reads the target database and runs no operation ([ADR 349](ADR%20349%20-%20A%20dry%20run%20takes%20exactly%20the%20inputs%20of%20the%20run%20it%20previews.md)) |

## Why

A tool that keeps only SQL scripts can't tell from a script what schema it leads to. So it runs all scripts in a shadow database and looks at the result. Prisma 7 did this in `migrate dev`, so users needed a second database, the right to create one, and the same extensions and versions in it.

A Prisma 8 migration names the contract it starts from and the contract it leads to ([ADR 001](ADR%20001%20-%20Migrations%20as%20Edges.md)), and both are files in the repository. So the schema it leads to is known without running it.

## Consequences

- Before a migration is applied, Prisma ORM can't tell whether an operation will fail on the real data. `db migrate` finds that out as it runs: it checks before and after each operation, and compares the result with the contract.
- To try a migration earlier, run `db migrate` against a copy of the database that you made yourself. A preflight service would do this for users ([ADR 365](ADR%20365%20-%20The%20CLI%20and%20Prisma%20ORM%20provide%20no%20preflight%20service.md)).
- No condition for reopening this decision is recorded.

## Alternatives considered

**Run each migration in a shadow database before the deploy, with a command `migration preflight`.** It would catch some mistakes in hand-written operations. But every user would again need the second database, and without the real data in it, a success there says little about the deploy.
