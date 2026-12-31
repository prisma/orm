---
type: Position
description: "A call of the ORM client must not use the primary key without being told: either the author states a condition that is unique, or the call is offered only for models that have such a key."
x-serves: [PRI-318604]
---

# Scope

Every call of the ORM client on SQL databases that needs to find a single row again, such as one that reads a row after writing it, apart from `updateFirst` and `deleteFirst`

# Presented in

* [The ORM client](../../../design/subjects/queries/orm-client.md)
