---
type: Position
description: "An application may call `cache.invalidate` for a transaction only after `db.transaction` has returned."
x-follows-from: [POS-62641]
---

# Scope

SQL databases. Before the commit, another request could read the old rows and store them again. It also has to make the call if `db.transaction` fails with `RUNTIME.TRANSACTION_COMMIT_FAILED`, because the changes may be stored all the same (POS-62641)

# Presented in

* [The cache](../../../design/subjects/runtime-and-middleware/the-cache.md)
