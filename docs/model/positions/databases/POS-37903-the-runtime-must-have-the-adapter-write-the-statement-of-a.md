---
type: Position
description: "The runtime must have the adapter write the statement of a plan, and pass it on to the driver without looking into it."
x-follows-from: [POS-25954]
---

# Scope

Every query on every database that no middleware stops or answers itself. On SQL databases, the statement of a prepared query is written only once, when it is prepared. On MongoDB, the adapter then writes it without its values, and puts these in at each run, before which the runtime checks the values of `$limit` and `$skip`

# Presented in

* [Databases](../../../design/subjects/databases.md)
* [Extending the runtime](../../../design/subjects/runtime-and-middleware/extending.md)
