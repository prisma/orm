---
type: Position
description: "Neither the command line nor Prisma ORM may provide a preflight service, which evaluates before a deploy whether an operation of a migration would fail."
x-serves: [PRI-852760]
---

# Scope

Every target. A target or an extension may provide such a service as an optional capability, and Prisma ORM then hands the migration to it and shows the result. `db migrate --dry-run` is no preflight service: of the possible failures, it shows only what the run would refuse before its first operation, and not a capability that the server lacks

# Presented in

* [Principles](../../../design/principles.md)
* [Migrations](../../../design/subjects/migrations.md)
* [Checking a migration before the deploy](../../../design/subjects/migrations/previewing.md)
* [ADR 365: The CLI and Prisma ORM provide no preflight service](../../../architecture%20docs/adrs/ADR%20365%20-%20The%20CLI%20and%20Prisma%20ORM%20provide%20no%20preflight%20service.md)
