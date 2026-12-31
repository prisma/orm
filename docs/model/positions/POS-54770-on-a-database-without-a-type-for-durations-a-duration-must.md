---
type: Position
description: "On a database without a type for durations, a `Duration` must be stored as the text in ISO 8601 that the application has written, and be read only as text."
x-follows-from: [POS-40743]
---

# Scope

SQLite, MySQL, MariaDB and MongoDB. The text isn't brought into another form, so an application that filters by durations has to write them in one form

# Presented in

* [Choosing a type](../../design/subjects/types-and-values/choosing-a-type.md)
