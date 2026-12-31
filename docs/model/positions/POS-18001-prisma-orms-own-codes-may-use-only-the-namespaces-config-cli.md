---
type: Position
description: "Prisma ORM's own codes may use only the namespaces `CONFIG`, `CLI`, `CONTRACT`, `PSL`, `PLAN`, `RUNTIME`, `ORM`, `DRIVER` and `MIGRATION`."
---

# Scope

Every code of Prisma ORM itself. `CONFIG` is for loading and checking the config and for something required that it lacks, `CLI` for how a command was called and for setting up a project, `CONTRACT` for writing, emitting and validating a contract and for whether a database satisfies it, `PSL` for the text of a Prisma schema, `PLAN` for planning a query, `RUNTIME` for running one, `ORM` for writing one with the ORM client or the query builder, `DRIVER` for the exchange with the database, and `MIGRATION` for writing, planning and running migrations. An extension can also have a namespace with its own name

# Presented in

* [Errors](../../design/subjects/errors.md)
* [Writing an error or a warning](../../design/subjects/errors/writing-errors.md)
