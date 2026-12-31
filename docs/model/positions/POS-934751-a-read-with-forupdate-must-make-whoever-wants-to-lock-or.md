---
type: Position
description: "A read with `forUpdate()` must make whoever wants to lock or change its rows wait until the transaction ends."
---

# Scope

The query builder and the ORM client on SQL databases. A read without a lock doesn't wait, and neither does one with `skipLocked` or `nowait`. The other three methods leave more to others: two reads with `forShare` don't wait for each other, while a change of the row, or a read with `forUpdate`, has to wait

# Presented in

* [The query builder and raw SQL](../../design/subjects/queries/query-builder-and-raw-sql.md)
