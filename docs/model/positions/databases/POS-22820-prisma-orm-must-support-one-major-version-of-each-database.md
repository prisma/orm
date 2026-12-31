---
type: Position
description: "Prisma ORM must support one major version of each database library at a time, and support for a new one is a breaking release."
---

# Scope

Every library that is a peer dependency, also that of a target by another author: a new major version is then a breaking release of the author's package. The reason, by ADR 219: the classes of two major versions aren't the same for `instanceof`, so Prisma ORM couldn't re-export them for both, and to wrap them would mean converting each value

# Presented in

* [Adding a database](../../../design/subjects/databases/adding-a-database.md)
