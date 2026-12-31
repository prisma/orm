---
type: Position
description: "A team should use `Raw` for a column type that no package knows only if the column just has to exist and raw SQL is enough for its values, and otherwise write an extension that describes the type."
x-follows-from: [POS-64506]
---

# Scope

SQL databases. An extension is needed, for example, if the ORM client is to filter or sort by the values, or if they are to have a TypeScript type (POS-64506)

# Presented in

* [Adding a type](../../../design/subjects/types-and-values/adding-a-type.md)
