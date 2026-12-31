---
type: Position
description: "`db migrate --dry-run` must write nothing, take none of the locks that the run takes, and read only Prisma's own tables, so that a role that may read nothing else can run it."
---

# Scope

Every target

# Presented in

* [What a script can rely on](../../../design/subjects/command-line/what-a-script-can-rely-on.md)
* [Migrations](../../../design/subjects/migrations.md)
* [Checking a migration before the deploy](../../../design/subjects/migrations/previewing.md)
* [ADR 364: Prisma ORM does not use a shadow database](../../../architecture%20docs/adrs/ADR%20364%20-%20Prisma%20ORM%20does%20not%20use%20a%20shadow%20database.md)
