---
type: Position
description: "The adapter must write the SQL of a query only once, after all middleware has rewritten it."
x-follows-from: [POS-92282]
---

# Scope

Every query on SQL databases, each time it is run. The SQL of a prepared statement is written once when it is prepared, and not again for each run. If a middleware asks for the hash of a call of the ORM client, the query is rewritten and its SQL is written once more for the hash

# Presented in

* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
