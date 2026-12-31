---
type: Position
description: "The files that Prisma ORM generates in an application must import only from packages that the application lists, by a name that is private to its own package, or by a relative path from another generated file."
---

# Scope

`contract.d.ts` and `migration.ts`, normally from the facade and the extensions. An application without a facade names modules of its own in the config

# Presented in

* [Adding a database](../../../design/subjects/databases/adding-a-database.md)
* [What a published package contains](../../../design/subjects/packages-and-layering/published-packages.md)
