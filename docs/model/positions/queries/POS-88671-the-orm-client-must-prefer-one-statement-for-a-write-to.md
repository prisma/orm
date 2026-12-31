---
type: Position
description: "The ORM client must prefer one statement for a write to several models if the database can write to several tables in one, and otherwise use a statement for each step."
x-follows-from: [POS-38730]
---

# Scope

Every write to several models on SQL databases, such as a user with a first post. Each step passes the generated keys on to the next

# Presented in

* [The ORM client](../../../design/subjects/queries/orm-client.md)
