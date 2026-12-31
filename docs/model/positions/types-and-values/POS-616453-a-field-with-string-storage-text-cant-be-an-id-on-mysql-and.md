---
type: Position
description: "A field with `String(storage: text)` can't be an `@id` on MySQL and MariaDB, nor `@unique` on MySQL."
x-follows-from: [POS-55407]
---

# Scope

MySQL and MariaDB, because MySQL can't index a `text` column as a whole. It holds up to 65,535 bytes. A longer text that has to be indexed gets a `length` instead

# Presented in

* [Choosing a type](../../../design/subjects/types-and-values/choosing-a-type.md)
