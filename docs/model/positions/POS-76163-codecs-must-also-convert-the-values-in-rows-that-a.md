---
type: Position
description: "Codecs must also convert the values in rows that a middleware has supplied."
x-follows-from: [POS-35400]
---

# Scope

Statements on every database that `intercept.onQuery` answers. As with rows from the database, a value for which no codec is known stays as it is. If a middleware answers a whole call of the ORM client, its result is returned as it is

# Presented in

* [Runtime and middleware](../../design/subjects/runtime-and-middleware.md)
* [Writing a middleware](../../design/subjects/runtime-and-middleware/writing-middleware.md)
