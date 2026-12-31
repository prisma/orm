---
type: Position
description: "An extension must bring only a codec, and no data type, if its values are values of a data type that Prisma ORM already has, and are stored in the column type of this data type."
---

# Scope

Every extension, such as the one for arktype, whose values are JSON documents of the type `jsonb`. A column type that has no data type yet needs one, even if its values look like those of another, such as `citext`. If the values are of another kind and are only stored in a known column type, such as a duration as text, the extension brings a data type that is stored as the known one

# Presented in

* [Adding a type](../../../design/subjects/types-and-values/adding-a-type.md)
* [Enums, lists and structured data](../../../design/subjects/types-and-values/enums-and-structured-data.md)
