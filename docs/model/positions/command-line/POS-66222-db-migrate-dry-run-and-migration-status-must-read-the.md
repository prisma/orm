---
type: Position
description: "`db migrate --dry-run` and `migration status` must read the database that they report on and start where it is, so they have no `--from` and there is no preview of a deploy without the database."
x-follows-from: [ASM-946220, POS-84180, POS-342409]
---

# Scope

Every contract space, also in CI and for pull requests. `migration graph` shows the migrations without a database, and `migration plan` and `migration new` have a `--from`, because it says where a new migration starts. For a deploy whose database CI must not change, there is `db migrate --dry-run` with a role that may read only Prisma ORM's own tables (POS-35483)

# Presented in

* [What a script can rely on](../../../design/subjects/command-line/what-a-script-can-rely-on.md)
* [Declined features](../../../design/subjects/declined-features.md)
* [Migrations](../../../design/subjects/migrations.md)
* [Checking a migration before the deploy](../../../design/subjects/migrations/previewing.md)
* [Refs](../../../design/subjects/migrations/refs.md)
