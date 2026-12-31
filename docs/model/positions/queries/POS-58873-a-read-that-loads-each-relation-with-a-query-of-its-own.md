---
type: Position
description: "A read that loads each relation with a query of its own gives its rows only when the last statement is finished, and not one after the other."
x-follows-from: [POS-85905]
---

# Scope

Reads with `include` on SQL databases whose contract lacks one of the three capabilities for one statement

# Presented in

* [The ORM client](../../../design/subjects/queries/orm-client.md)
