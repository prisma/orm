---
type: Position
description: "Prisma ORM must refuse a package whose contract declares a PostgreSQL extension, because only the application may declare one."
x-follows-from: [POS-96594]
---

# Scope

Every extension of Prisma ORM for PostgreSQL. A database can have the PostgreSQL extension only once, and in which schema it belongs is a decision of the project

# Presented in

* [Glossary](../../design/glossary.md)
* [Extensions](../../design/subjects/extensions.md)
* [Writing an extension](../../design/subjects/extensions/writing-an-extension.md)
