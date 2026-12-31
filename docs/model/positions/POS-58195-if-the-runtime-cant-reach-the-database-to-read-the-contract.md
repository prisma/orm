---
type: Position
description: "If the runtime can't reach the database to read the contract signature, the query must fail with the error of the connection, and the next one must make the check."
---

# Scope

Every client on a SQL database, if there is no connection, if it breaks while the signature is read, or if a SQLite database is busy or locked. A server that answers with an error, for example because the sign-in is refused, has been reached: the client warns, and doesn't check again

# Presented in

* [Runtime and middleware](../../design/subjects/runtime-and-middleware.md)
