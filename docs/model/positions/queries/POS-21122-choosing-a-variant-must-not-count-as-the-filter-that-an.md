---
type: Position
description: "Choosing a variant must not count as the filter that an update or a delete needs."
x-follows-from: [POS-52560]
---

# Scope

Every variant in the ORM client. To change every row of a variant, the author writes `where(all())`

# Presented in

* [The ORM client](../../../design/subjects/queries/orm-client.md)
