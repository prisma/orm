---
type: Position
description: "An `in` list that a user writes must reach the database as written, and must not be split into several queries."
x-follows-from: [POS-84220]
---

# Scope

Every such list in the ORM client. The lists of keys that the client builds itself, to load a relation with a query of its own, are split

# Presented in

* [The ORM client](../../../design/subjects/queries/orm-client.md)
