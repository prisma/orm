# ADR 364 — Prisma ORM does not use a shadow database

**Status:** Accepted

## Decision

Prisma ORM does not use a shadow database, and no part of it creates one, manages one or connects to one. A shadow database is a temporary second database in which a migration tool runs migrations to learn what they do.

Use this instead:

| You want to know | Use |
| --- | --- |
| What has to change | `migration plan`, which compares two contracts and needs no database |
| Whether the migration files agree with each other | `migration check`, which reads only files |
| Whether a database has drifted | `db verify`, which compares it with the contract |
| What a deploy will do | `db migrate --dry-run`, which reads the target database and runs no operation ([ADR 349](ADR%20349%20-%20A%20dry%20run%20takes%20exactly%20the%20inputs%20of%20the%20run%20it%20previews.md)) |

## Why

Tools whose migrations are SQL scripts need a shadow database, because a script doesn't say what schema it leads to. The tool has to run all scripts and look at the result. Prisma 7 did this in `migrate dev`, so users needed a second database, the right to create one, and the same extensions and versions in it.

A Prisma 8 migration names the contract it starts from and the contract it leads to, and both are files in the repository. So the schema it leads to is known without running it.

## Consequences

- Before a migration is applied, Prisma ORM can't tell whether an operation will fail on the real data. `db migrate` finds that out as it runs: it checks before and after each operation, and compares the result with the contract.
- To try a migration earlier, run `db migrate` against a copy of the database that you made yourself. A service that does this for users would be a preflight, which [ADR 365](ADR%20365%20-%20A%20preflight%20comes%20from%20the%20user%27s%20stack%2C%20not%20from%20the%20CLI.md) covers.
- No condition for reopening this decision is recorded.

## Alternatives considered

**Run each migration in a shadow database before the deploy, with a command `migration preflight`.** It would catch some mistakes in hand-written operations. But every user would again need the second database, and without the real data in it, a success there says little about the deploy.
