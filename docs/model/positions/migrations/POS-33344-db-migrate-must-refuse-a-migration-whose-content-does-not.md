---
type: Position
description: "`db migrate` must refuse a migration whose content does not match the hash that it carries."
x-follows-from: [POS-882236]
---

# Scope

Every migration on every target, before the run changes anything but Prisma's own tables, which are brought up to date first

# Presented in

* [Migrations](../../../design/subjects/migrations.md)
* [Contract spaces](../../../design/subjects/migrations/contract-spaces.md)
* [The files of a migration](../../../design/subjects/migrations/migration-files.md)
* [Running a migration](../../../design/subjects/migrations/running.md)
