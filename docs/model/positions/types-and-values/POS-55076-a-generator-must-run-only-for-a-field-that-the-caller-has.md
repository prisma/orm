---
type: Position
description: "A generator must run only for a field that the caller has left out."
---

# Scope

Writes of the ORM client on every database, and of the query builder on SQL databases. `null` is a value that the caller has given. In the ORM client, `undefined` counts as left out. In an insert of the query builder, a field with `undefined` counts as given, so no generator runs

# Presented in

* [Generated values](../../../design/subjects/types-and-values/generated-values.md)
