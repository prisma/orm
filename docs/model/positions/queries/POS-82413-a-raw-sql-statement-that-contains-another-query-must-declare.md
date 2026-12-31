---
type: Position
description: "A raw SQL statement that contains another query must declare its own result."
x-follows-from: [POS-17009, POS-23014]
---

# Scope

Every raw statement with another query in it. What the inner query returns isn't taken over, because the outer one can rename, combine or leave out its columns. The author can reuse the declaration of a column of an inner raw query, as in `inner.returns.postCount`

# Presented in

* [The query builder and raw SQL](../../../design/subjects/queries/query-builder-and-raw-sql.md)
