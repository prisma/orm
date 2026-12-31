---
type: Position
description: "The numbers in a JSON document must reach the application as a JavaScript `number`, which can round them."
x-follows-from: [POS-51538]
---

# Scope

Every field of the type `Json` on a SQL database. On MongoDB, an integer beyond 2^53 − 1 in such a field is refused when it is read

# Presented in

* [Types and values](../../../design/subjects/types-and-values.md)
