---
type: Position
description: "Stored JSON must be checked when it is read, before objects are created from it."
---

# Scope

Every file that Prisma ORM stores, such as `contract.json`, `migration.json` and `ops.json`. The code behind this check relies on the objects. In `ops.json`, the framework checks the fields that all targets share, and the target checks its own

# Presented in

* [Structures that recur in the code](../../../design/subjects/packages-and-layering/recurring-structures.md)
