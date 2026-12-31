---
type: Position
description: "On a database without a type for durations, two texts for the same duration, such as `PT60M` and `PT1H`, aren't equal."
x-follows-from: [POS-40743]
---

# Scope

SQLite, MySQL, MariaDB and MongoDB, which store the text. PostgreSQL compares durations by their length

# Presented in

* [Choosing a type](../../design/subjects/types-and-values/choosing-a-type.md)
