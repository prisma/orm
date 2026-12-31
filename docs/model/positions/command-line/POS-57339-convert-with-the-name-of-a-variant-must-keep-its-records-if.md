---
type: Position
description: "`--convert` with the name of a variant must keep its records if the stored value by which the variant is recognized changes."
---

# Scope

`migration plan` and `db update`, on PostgreSQL, SQLite and MongoDB. On MySQL and MariaDB, both commands refuse `--convert`, and the change can be written by hand in a migration from `migration new`

# Presented in

* [What a script can rely on](../../../design/subjects/command-line/what-a-script-can-rely-on.md)
* [Planning a migration](../../../design/subjects/migrations/planning.md)
