---
type: Position
description: "On SQLite and MongoDB, `Decimal` takes no `precision` and no `scale`, `String` no `length` and no `storage: varchar`, and `DateTime` no `precision` and no `storage: timestamp`."
x-follows-from: [POS-50811, POS-81167]
---

# Scope

SQLite and MongoDB. These arguments are an error there. For a `DateTime`, `as: string` and `as: temporal` don't bring more than three digits after the second either (POS-83581)

# Presented in

* [Choosing a type](../../design/subjects/types-and-values/choosing-a-type.md)
