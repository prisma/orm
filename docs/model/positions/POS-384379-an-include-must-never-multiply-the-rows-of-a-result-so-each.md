---
type: Position
description: "An `include` must never multiply the rows of a result, so each record comes back once, however many related ones it has."
---

# Scope

Every read with `include` in the ORM client on SQL databases, so a limit counts the records of the model. For MongoDB, there is POS-76464

# Presented in

* [The ORM client](../../design/subjects/queries/orm-client.md)
