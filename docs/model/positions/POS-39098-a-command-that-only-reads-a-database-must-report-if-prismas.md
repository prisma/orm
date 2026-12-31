---
type: Position
description: "A command that only reads a database must report if Prisma's own tables are behind."
---

# Scope

Every target. `db verify`, `migration status`, `migration log` and every dry run report it if the tables are still as a release candidate left them. If an earlier release left them behind, `db verify` reports it

# Presented in

* [Contract spaces](../../design/subjects/migrations/contract-spaces.md)
