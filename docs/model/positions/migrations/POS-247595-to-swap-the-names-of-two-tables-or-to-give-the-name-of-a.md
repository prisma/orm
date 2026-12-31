---
type: Position
description: "To swap the names of two tables, or to give the name of a removed table to another model, the author has to write two migrations and run the first before planning the second."
x-follows-from: [POS-33430]
---

# Scope

Every target that plans renames. To swap, the first migration gives both tables names that nothing uses, and the second their final ones. Otherwise the first one removes the model. The refusal names this way

# Presented in

* [Planning a migration](../../../design/subjects/migrations/planning.md)
