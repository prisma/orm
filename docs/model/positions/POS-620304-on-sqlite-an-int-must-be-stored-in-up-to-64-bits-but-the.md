---
type: Position
description: "On SQLite, an `Int` must be stored in up to 64 bits, but the application can read and write only values up to 2^53 − 1."
x-follows-from: [POS-51538]
---

# Scope

SQLite, because the application gets a `number`. A larger value is refused. On the other databases, an `Int` has 32 bits

# Presented in

* [Choosing a type](../../design/subjects/types-and-values/choosing-a-type.md)
