---
type: Position
description: "A codec for a JavaScript `Date` must drop digits below a millisecond when it reads a row."
x-follows-from: [POS-51538, POS-69131]
---

# Scope

Columns that store more than three digits after the second. A default with such digits is refused

# Presented in

* [Types and values](../../../design/subjects/types-and-values.md)
* [Adding a type](../../../design/subjects/types-and-values/adding-a-type.md)
* [Choosing a type](../../../design/subjects/types-and-values/choosing-a-type.md)
