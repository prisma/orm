---
type: Position
description: "When the function passed to `db.transaction` has finished, the transaction must commit, and the caller must get the value that the function has returned."
---

# Scope

SQL databases. If the timeout has run out before, or a savepoint is still open, the transaction doesn't commit, and `db.transaction` fails. The commit itself can fail, too. If a middleware throws after the commit, the caller gets its error, and the changes stay

# Presented in

* [Runtime and middleware](../../design/subjects/runtime-and-middleware.md)
