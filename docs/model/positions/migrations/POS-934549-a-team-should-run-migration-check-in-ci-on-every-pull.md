---
type: Position
description: "A team should run `migration check` in CI on every pull request, and merge none while it fails."
x-follows-from: [POS-74183, POS-331453]
x-serves: [PRI-245748]
---

# Scope

Every project with migrations, also for pull requests from forks, because the command needs no database

# Presented in

* [Migrations](../../../design/subjects/migrations.md)
* [Checking a migration before the deploy](../../../design/subjects/migrations/previewing.md)
