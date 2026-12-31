---
type: Position
description: "An extension must state for an aggregate its name, which input it accepts, the codec of its result, and whether the result can be `null`, and Prisma ORM must not guess any of these."
x-serves: [PRI-318604]
---

# Scope

Every aggregate that an extension adds, because the database often returns another type than that of the column. The input can be one type, every type with a certain trait, any, or none. The codec of the result can be a certain one or that of the input, as for `min`

# Presented in

* [Writing an extension](../../design/subjects/extensions/writing-an-extension.md)
