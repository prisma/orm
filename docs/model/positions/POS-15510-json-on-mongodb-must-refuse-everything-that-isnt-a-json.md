---
type: Position
description: "`Json` on MongoDB must refuse everything that isn't a JSON value, also deep inside the value, and `Bson` must take everything that MongoDB can store."
---

# Scope

MongoDB, wherever the codec of the field converts the value: when the ORM client writes it, and when it is read by the type of the field. The error names the path inside the field. Values that are written directly into the query builder or a raw command are sent as they are. For data that contains dates or ids of MongoDB, the field has the type `Bson`

# Presented in

* [Choosing a type](../../design/subjects/types-and-values/choosing-a-type.md)
