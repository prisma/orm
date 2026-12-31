---
type: Position
description: "If the data of a write has a field that is `undefined`, the ORM client must leave the field out."
x-follows-from: [POS-585516]
---

# Scope

Creates, updates and upserts in the ORM client on every database, because this never makes a statement change more rows. `null` is a value and is stored. In a filter, `undefined` is refused (POS-86182), and so is a parameter of a prepared statement, also in a write (POS-45888)

# Presented in

* [The ORM client](../../design/subjects/queries/orm-client.md)
