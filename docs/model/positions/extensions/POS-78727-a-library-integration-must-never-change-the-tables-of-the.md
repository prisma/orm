---
type: Position
description: "A library integration must never change the tables of the database, nor run `contract emit`, `db update` or a migration for the developer."
x-follows-from: [POS-73248]
---

# Scope

Every library integration, because this belongs to the way in which the application changes its database

# Presented in

* [Library integrations](../../../design/subjects/extensions/connecting-another-library.md)
