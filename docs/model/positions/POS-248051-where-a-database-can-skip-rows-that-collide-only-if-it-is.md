---
type: Position
description: "Where a database can skip rows that collide only if it is told which constraint is meant, the call has to name the columns in `conflictOn`."
x-follows-from: [POS-79829]
---

# Scope

SQL databases with `db.insertOnConflictSkip` and without `db.insertOnConflictWithoutTarget`. With both, `conflictOn` may be left out

# Presented in

* [Capabilities](../../design/subjects/databases/capabilities.md)
