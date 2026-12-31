---
type: Position
description: "A project that still runs Prisma 7 must be able to name its `schema.prisma` as the source of its contract for Prisma 8, as long as Prisma 7 is supported."
x-serves: [GOL-700366]
x-follows-from: [ASM-594194]
---

# Scope

Projects on PostgreSQL, for the transition only. On MongoDB, the same applies to the schema of a Prisma 6 project. When the project stops running Prisma 7, it converts its schema

# Presented in

* [Purpose](../../../design/purpose.md)
* [Glossary](../../../design/glossary.md)
* [Setting up a project](../../../design/subjects/command-line/setting-up-a-project.md)
* [Emitting the contract](../../../design/subjects/data-contract/emitting.md)
* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
