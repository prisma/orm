---
type: Position
description: "An application must be able to abort a query by an `AbortSignal` that it passes with the plan."
---

# Scope

Every plan that is run with `query` or `execute`, and every run of a prepared statement, on every database: `db.query(plan, { signal })`, or the same functions of the client's runtime. On MongoDB, where `db.query` is the query builder, only those of the runtime

# Presented in

* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
* [Creating and closing a client](../../../design/subjects/runtime-and-middleware/client.md)
