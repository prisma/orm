---
type: Position
description: "The ORM client must run a read with an empty filter, which returns every record."
x-follows-from: [POS-585516]
---

# Scope

Reads on SQL databases, because no condition in such a filter lacks a value. An update or a delete with an empty filter is refused (POS-52560)

# Presented in

* [The ORM client](../../design/subjects/queries/orm-client.md)
