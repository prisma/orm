---
type: Position
description: "An application must be able to set the isolation level and the timeout of a transaction, for the client and for a single call."
---

# Scope

Transactions that are started with `db.transaction`, on SQL databases: `transactionOptions` on the client, or the options of the call. A nested transaction takes none (POS-95607)

# Presented in

* [Transactions](../../design/subjects/runtime-and-middleware/transactions.md)
