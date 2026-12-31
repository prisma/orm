---
type: Position
description: "If a query takes longer than the limit set for the library `pg`, its error must have the code `DRIVER.QUERY_TIMEOUT`."
x-follows-from: [POS-99698]
---

# Scope

PostgreSQL, for the option `query_timeout` of `pg`. The statement may still be stored. If it is the commit of `db.transaction` that takes too long, the code is `RUNTIME.TRANSACTION_COMMIT_FAILED`, with this error in `cause`. If the connection is lost before the time has passed, the error is a `SqlConnectionError`

# Presented in

* [Errors](../../../design/subjects/errors.md)
