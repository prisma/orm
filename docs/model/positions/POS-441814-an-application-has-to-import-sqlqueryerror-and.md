---
type: Position
description: "An application has to import `SqlQueryError` and `SqlConnectionError` from the package of the SQL family, because the facade lacks them."
x-follows-from: [POS-49155]
---

# Scope

Every application on a SQL database, although the facade is meant to offer everything that the code of an application needs (POS-85051)

# Presented in

* [Errors](../../design/subjects/errors.md)
* [Prisma ORM's npm packages](../../design/subjects/packages-and-layering/npm-packages.md)
