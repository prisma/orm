---
type: Position
description: "Each kind of generated id in text form must have a type alias that stands for a column of the right length, such as `Ulid` for `Char(26)`."
x-follows-from: [ASM-303391]
---

# Scope

SQL databases: `Ulid`, `UuidString`, `Nanoid`, `Cuid2` and `Ksuid`. On SQLite, MySQL and MariaDB, the names begin with `sql.`

# Presented in

* [Choosing a type](../../../design/subjects/types-and-values/choosing-a-type.md)
* [Generated values](../../../design/subjects/types-and-values/generated-values.md)
