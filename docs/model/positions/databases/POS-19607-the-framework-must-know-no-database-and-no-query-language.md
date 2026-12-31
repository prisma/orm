---
type: Position
description: "The framework must know no database and no query language."
x-serves: [PRI-852760]
---

# Scope

All code of the framework, in `packages/1-framework`, which serves every database. Only two lists there name databases or their packages: the one from which `orm init` offers a choice, and the one with the version of each package in a release. The parser for the Prisma Schema Language is there, too, because all families share it (POS-65754)

# Presented in

* [Principles](../../../design/principles.md)
* [Glossary](../../../design/glossary.md)
* [Writing a command](../../../design/subjects/command-line/writing-a-command.md)
* [Databases](../../../design/subjects/databases.md)
* [Extensions](../../../design/subjects/extensions.md)
* [Packages and layering](../../../design/subjects/packages-and-layering.md)
* [Where the code of Prisma ORM is](../../../design/subjects/packages-and-layering/where-the-code-stands.md)
