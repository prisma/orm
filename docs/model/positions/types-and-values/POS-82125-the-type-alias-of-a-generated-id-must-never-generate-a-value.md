---
type: Position
description: "The type alias of a generated id must never generate a value."
---

# Scope

`Ulid`, `UuidString`, `Nanoid`, `Cuid2` and `Ksuid`, because a field that refers to such an id needs the same column but must not get a new value. Other aliases, such as `temporal.CreatedAt`, can generate one

# Presented in

* [Generated values](../../../design/subjects/types-and-values/generated-values.md)
