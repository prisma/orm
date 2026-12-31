---
type: Position
description: "A call whose result can be looped over must be sent only when the application begins to read this result."
---

# Scope

Every such call on every database: `all()`, `query` with a plan, and the writes `createAll`, `updateAll` and `deleteAll` of the ORM client. So such a write changes nothing until its result is awaited or looped over. Calls that return a promise of a record, a number or a list, such as `first()`, `updateAndCount`, `execute` and `groupBy(…).aggregate(…)`, start at once

# Presented in

* [Runtime and middleware](../../design/subjects/runtime-and-middleware.md)
* [Transactions](../../design/subjects/runtime-and-middleware/transactions.md)
