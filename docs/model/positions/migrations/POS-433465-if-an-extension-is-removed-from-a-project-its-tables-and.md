---
type: Position
description: "If an extension is removed from a project, its tables and functions stay in the database until a later command or migration drops them."
x-follows-from: [POS-25785, POS-46023]
---

# Scope

Every target. `contract emit` and `db migrate` leave them. The next `db update` plans to drop the tables, but not what no contract can list, such as functions

# Presented in

* [Contract spaces](../../../design/subjects/migrations/contract-spaces.md)
