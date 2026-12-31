---
type: Position
description: "If a team accepts the change of a column's type with `--delete`, the database must convert the values itself, and none is deleted."
x-follows-from: [POS-419355]
---

# Scope

PostgreSQL and SQLite. On PostgreSQL, the database cuts a text that is too long for the new `length`, and rounds a number with too many digits after the point. If it can't convert a value, such as `abc` to an integer, the migration fails. If the author knows a better conversion, they pass `--convert` (POS-148554)

# Presented in

* [Choosing a type](../../../design/subjects/types-and-values/choosing-a-type.md)
