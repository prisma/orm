---
type: Position
description: "With `skipLocked`, a read must leave out the rows that somebody else has locked, and with `nowait`, it must fail at once instead of waiting."
---

# Scope

Reads with a row lock in the query builder and the ORM client on SQL databases, if the contract lists the capability for the option

# Presented in

* [The query builder and raw SQL](../../design/subjects/queries/query-builder-and-raw-sql.md)
