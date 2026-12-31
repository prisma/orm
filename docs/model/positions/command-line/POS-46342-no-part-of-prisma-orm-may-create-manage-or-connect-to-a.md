---
type: Position
description: "No part of Prisma ORM may create, manage or connect to a shadow database, a temporary second database in which migrations are tried out."
x-follows-from: [ASM-968912, POS-51674, POS-58173]
---

# Scope

Every command, and the planning, checking and running of migrations on every target. A service that tries out migrations before a deploy, which an extension or the support for a database may provide, decides itself in which database it does so. Users may also run `db migrate` against a copy of a database that they have made themselves

# Presented in

* [What a script can rely on](../../../design/subjects/command-line/what-a-script-can-rely-on.md)
* [Migrations](../../../design/subjects/migrations.md)
* [The commands for migrations](../../../design/subjects/migrations/commands.md)
* [Checking a migration before the deploy](../../../design/subjects/migrations/previewing.md)
* [Running a migration](../../../design/subjects/migrations/running.md)
* [ADR 364: Prisma ORM does not use a shadow database](../../../architecture%20docs/adrs/ADR%20364%20-%20Prisma%20ORM%20does%20not%20use%20a%20shadow%20database.md)
* [ADR 365: The CLI and Prisma ORM provide no preflight service](../../../architecture%20docs/adrs/ADR%20365%20-%20The%20CLI%20and%20Prisma%20ORM%20provide%20no%20preflight%20service.md)
