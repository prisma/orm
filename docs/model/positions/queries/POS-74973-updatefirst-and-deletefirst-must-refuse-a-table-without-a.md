---
type: Position
description: "`updateFirst` and `deleteFirst` must refuse a table without a key that tells the row from all others."
x-follows-from: [POS-11800]
---

# Scope

The ORM client on SQL databases. The key is the primary key, or a unique constraint whose columns can't be `NULL`. A read with a filter needs no key, and neither does a write to all rows that a filter matches

# Presented in

* [The ORM client](../../../design/subjects/queries/orm-client.md)
