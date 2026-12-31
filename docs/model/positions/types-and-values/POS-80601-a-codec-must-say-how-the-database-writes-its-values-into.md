---
type: Position
description: "A codec must say how the database writes its values into JSON, in a form that the codec reads like that of an ordinary row."
x-follows-from: [POS-23205]
---

# Scope

Codecs for SQL databases, because `include` can load rows as JSON. There is no default for this, because an omission would go unnoticed until it changes a value

# Presented in

* [Types and values](../../../design/subjects/types-and-values.md)
* [Adding a type](../../../design/subjects/types-and-values/adding-a-type.md)
