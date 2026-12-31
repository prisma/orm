---
type: Position
description: "On PostgreSQL, a UUID should be stored in a column of the type `Uuid`, and not as text."
---

# Scope

PostgreSQL. A `Uuid` takes less space, and the database refuses what isn't a UUID. With `uuid(7)`, new ids are also added at the end of the index

# Presented in

* [Choosing a type](../../../design/subjects/types-and-values/choosing-a-type.md)
* [Generated values](../../../design/subjects/types-and-values/generated-values.md)
