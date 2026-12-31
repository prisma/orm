---
type: Position
description: "A read that loads each relation with a query of its own must have a key for every parent table that identifies its rows."
x-follows-from: [POS-85905]
---

# Scope

Reads with `include` on SQL databases whose contract lacks one of the three capabilities for one statement

# Presented in

* [The ORM client](../../../design/subjects/queries/orm-client.md)
