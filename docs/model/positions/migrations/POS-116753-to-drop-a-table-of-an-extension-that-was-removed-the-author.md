---
type: Position
description: "To drop a table of an extension that was removed, the author has to write the operation into a migration of the application by hand, because `migration plan` finds the table in neither contract."
x-follows-from: [POS-74183, POS-433465]
---

# Scope

Every target. Where `db update` may change the database, it plans to drop the table by itself

# Presented in

* [Contract spaces](../../../design/subjects/migrations/contract-spaces.md)
