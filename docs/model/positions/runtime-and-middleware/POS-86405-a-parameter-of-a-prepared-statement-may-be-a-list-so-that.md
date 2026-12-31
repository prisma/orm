---
type: Position
description: "A parameter of a prepared statement may be a list, so that one statement serves any number of values."
x-follows-from: [POS-74518]
---

# Scope

PostgreSQL. In the query builder: in filters with `in` and `notIn`, compared with a list column by `eq` and `ne`, and as the value of a list column in an update, but not in an insert. In the ORM client: only with `in` and `notIn` on a field with a single value, if neither the list nor its elements may be `null`. In raw SQL: anywhere. The price is that PostgreSQL may plan the query without regard to the length of the list, which can be slower

# Presented in

* [Prepared statements](../../../design/subjects/runtime-and-middleware/prepared-statements.md)
