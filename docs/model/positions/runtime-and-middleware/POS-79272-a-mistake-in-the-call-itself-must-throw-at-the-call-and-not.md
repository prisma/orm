---
type: Position
description: "A mistake in the call itself must throw at the call, and not only when the result is read."
---

# Scope

Every client on a SQL database, for example a query of the ORM client that needs a capability which isn't in the contract, or a prepared statement that is given something other than a runtime, a connection or a transaction. There are exceptions. `connect`, `db.transaction` and `db.prepare` reject their promise, for example for a wrong address, for wrong options, for a capability that isn't in the contract, or for a declared parameter that isn't used. A plan that was built for another contract, and a missing or `undefined` value for a prepared statement, are reported when the statement runs

# Presented in

* [Creating and closing a client](../../../design/subjects/runtime-and-middleware/client.md)
