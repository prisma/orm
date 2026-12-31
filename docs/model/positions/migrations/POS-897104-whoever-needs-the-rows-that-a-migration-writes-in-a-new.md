---
type: Position
description: "Whoever needs the rows that a migration writes in a new database has to build it with `db migrate`, and not with `db init`."
x-follows-from: [POS-30677, POS-38172]
---

# Scope

Every project with migrations, on every target. If that migration changes only data, `--to` has to name a ref that requires its data invariant

# Presented in

* [Changing a database](../../../design/subjects/migrations/changing-a-database.md)
