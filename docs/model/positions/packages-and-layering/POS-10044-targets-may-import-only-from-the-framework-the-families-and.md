---
type: Position
description: "Targets may import only from the framework, the families and their own domain, and extensions from every domain."
---

# Scope

Every target and every extension. Within the targets domain, a package may import the code that several targets share, and packages of its own database with a lower number. In Prisma's repository, only MariaDB's packages may import those of another database, MySQL. A target from somebody else may build on another target of its family. The facades of SQL databases also contain the ORM client, which belongs to the extensions domain

# Presented in

* [Packages and layering](../../../design/subjects/packages-and-layering.md)
* [Where the code of Prisma ORM is](../../../design/subjects/packages-and-layering/where-the-code-stands.md)
