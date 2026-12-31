---
type: Position
description: "Prisma ORM must not rename the id of a codec."
---

# Scope

Every codec, because its id stands in every contract and enters the hash, even if it no longer matches the name of the type. If one ever has to change, both ids must be accepted for one release line, and `contract emit` writes the new one

# Presented in

* [Adding a type](../../../design/subjects/types-and-values/adding-a-type.md)
