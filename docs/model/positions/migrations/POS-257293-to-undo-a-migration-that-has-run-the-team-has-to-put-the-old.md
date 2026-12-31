---
type: Position
description: "To undo a migration that has run, the team has to put the old models back, run `contract emit`, and plan a further migration that leads to the earlier contract."
x-follows-from: [POS-97708]
---

# Scope

Every target. A migration that changed only data has no earlier contract, so its correction is written by hand with `migration new`. What was dropped doesn't come back

# Presented in

* [Changing a database](../../../design/subjects/migrations/changing-a-database.md)
