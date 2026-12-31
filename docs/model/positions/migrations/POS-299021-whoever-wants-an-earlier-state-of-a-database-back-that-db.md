---
type: Position
description: "Whoever wants an earlier state of a database back that `db update` changes has to put the models back, and run `contract emit` and `db update` again."
x-follows-from: [POS-37063, POS-40320]
---

# Scope

Every target. If a migration or a ref names the earlier contract, `db update --to` goes there directly. What was dropped on the way doesn't come back

# Presented in

* [Changing a database](../../../design/subjects/migrations/changing-a-database.md)
