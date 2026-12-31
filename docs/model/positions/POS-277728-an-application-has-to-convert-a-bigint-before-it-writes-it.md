---
type: Position
description: "An application has to convert a `bigint` before it writes it as JSON, because `JSON.stringify` refuses it."
x-follows-from: [POS-90240]
---

# Scope

Every `BigInt` field that is read as a `bigint`

# Presented in

* [Types and values](../../design/subjects/types-and-values.md)
* [Choosing a type](../../design/subjects/types-and-values/choosing-a-type.md)
