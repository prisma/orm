---
type: Position
description: "Code that several targets need, but none fills in, must stand beside the targets, in a package that depends on no database and no family."
x-follows-from: [POS-910639]
---

# Scope

Also code that only targets of one family use so far, if it isn't tied to this family. For example the check whether a text is a decimal number. Code that only one family can use stays in that family. The folder is `packages/3-targets/0-shared`

# Presented in

* [Glossary](../../../design/glossary.md)
* [Packages and layering](../../../design/subjects/packages-and-layering.md)
* [Where the code of Prisma ORM is](../../../design/subjects/packages-and-layering/where-the-code-stands.md)
