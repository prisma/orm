---
type: Position
description: "The team must add an extension of Prisma ORM in `prisma.config.ts`, and not in the Prisma schema."
---

# Scope

Every extension of Prisma ORM except middleware, which is named only in the client's list `middleware`. The client needs most extensions in its own list, too. `extension postgis {}` in a Prisma schema declares an extension of PostgreSQL

# Presented in

* [Glossary](../../../design/glossary.md)
* [Prisma Schema Language](../../../design/subjects/data-contract/prisma-schema-language.md)
* [Extensions](../../../design/subjects/extensions.md)
