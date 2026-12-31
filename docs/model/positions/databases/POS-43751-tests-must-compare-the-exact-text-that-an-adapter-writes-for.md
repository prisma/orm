---
type: Position
description: "Tests must compare the exact text that an adapter writes for a set of typical queries, with and without a capability where one matters."
x-follows-from: [POS-33500]
---

# Scope

Every adapter. The queries cover what is selected, conditions, joins, grouping, order, limits, `NULL`, and what the ORM client usually asks for. On MongoDB, the tests compare the command

# Presented in

* [Adding a database](../../../design/subjects/databases/adding-a-database.md)
