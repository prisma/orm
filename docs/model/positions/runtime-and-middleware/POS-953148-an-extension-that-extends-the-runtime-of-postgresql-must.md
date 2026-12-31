---
type: Position
description: "An extension that extends the runtime of PostgreSQL must name `@prisma/orm-postgres` as a peer dependency, and any other extension must not name the package from which an application imports its client."
x-follows-from: [POS-31174, POS-34478]
---

# Scope

Every extension for PostgreSQL. The first extends a class of this package and so works only with it, as the extension for Supabase does. The others work with each such package for the database

# Presented in

* [Extending the runtime](../../../design/subjects/runtime-and-middleware/extending.md)
