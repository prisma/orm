---
type: Position
description: "If a decision depends on a row, every request that decides by it has to read the row with a lock."
x-follows-from: [POS-934751]
---

# Scope

Applications on SQL databases, for example a shop that sells the last item. A read without a lock doesn't wait for the others, so two requests can both read the same stock and both sell it

# Presented in

* [The query builder and raw SQL](../../design/subjects/queries/query-builder-and-raw-sql.md)
