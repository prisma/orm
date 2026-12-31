---
type: Position
description: "Without a `db` ref and without `--from`, `migration plan` and `migration new` must refuse and ask for a start if the project has migrations."
---

# Scope

The application's contract space. With `--advance-ref`, `migration plan` has a start. If the project has no migrations either, they start at the empty contract

# Presented in

* [Changing a database](../../design/subjects/migrations/changing-a-database.md)
* [Planning a migration](../../design/subjects/migrations/planning.md)
