---
type: Position
description: "If the contract doesn't require `db.returning`, the ORM client must read the written records with a statement of its own."
x-follows-from: [POS-30548, POS-50893]
---

# Scope

Every write of the ORM client that returns records, on SQL databases. After a create or an update, the client reads them by their key, and after an `upsert`, by the fields that decide whether the record exists already. Before an update, it finds the keys with the filter, and before a delete, it reads the records with the filter. If the contract requires `db.returning`, the database can return the records with the write itself, except what this statement can't return, such as related records from `include`, which the client reads with a statement of its own

# Presented in

* [Principles](../../../design/principles.md)
* [The ORM client](../../../design/subjects/queries/orm-client.md)
