---
type: Position
description: "An extension may report a failure under a namespace of Prisma ORM if it is of that kind."
---

# Scope

Every extension. The one for pgvector, for example, reports a wrong argument as `ORM.ARGUMENT_INVALID`. Only Prisma's own extensions may define new codes there

# Presented in

* [Writing an error or a warning](../../design/subjects/errors/writing-errors.md)
