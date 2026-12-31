---
type: Position
description: "If the new type of a field could lose something and the author knows a better conversion than the database, they have to pass `--convert`, because with `--delete` the database converts the values as well as it can."
---

# Scope

`migration plan`, on every target that plans `--convert` for a field. The column stays in both cases. On PostgreSQL, the run stops at a value that the database can't convert. POS-378230 says what the database does with the values

# Presented in

* [Planning a migration](../../../design/subjects/migrations/planning.md)
