---
type: Position
description: "The runtime must compare the contract signature before a middleware can answer a statement, so that the answer doesn't suppress the warning."
x-follows-from: [POS-35519]
---

# Scope

The first statement of a client on a SQL database. If a whole call of the ORM client is answered, there is no statement, and nothing is compared for it

# Presented in

* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
