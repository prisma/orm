---
type: Position
description: "Everything that is sent through `tx` must run on the connection of the transaction."
---

# Scope

Every transaction that is started with `db.transaction`, on SQL databases. A prepared statement runs there if it is given `tx`
