---
type: Position
description: "A read that locks rows and the write that follows from it have to be in the same transaction."
x-follows-from: [POS-934751]
---

# Scope

Every read with one of the four lock methods. Outside of a transaction, the lock ends with the statement and protects nothing

# Presented in

* [The query builder and raw SQL](../../../design/subjects/queries/query-builder-and-raw-sql.md)
