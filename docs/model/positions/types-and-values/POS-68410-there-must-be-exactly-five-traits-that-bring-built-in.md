---
type: Position
description: "There must be exactly five traits that bring built-in operators: `equality`, `order`, `boolean`, `numeric` and `textual`."
---

# Scope

Every codec. A package can't add another trait that brings a built-in operator. An extension can give its codecs traits of its own, with its name in front, such as `cipherstash:equality`, which only its own functions use

# Presented in

* [Glossary](../../../design/glossary.md)
* [Types and values](../../../design/subjects/types-and-values.md)
* [Adding a type](../../../design/subjects/types-and-values/adding-a-type.md)
