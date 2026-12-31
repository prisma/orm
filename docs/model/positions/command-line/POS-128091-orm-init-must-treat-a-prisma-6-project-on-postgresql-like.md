---
type: Position
description: "`orm init` must treat a Prisma 6 project on PostgreSQL like one of Prisma 7, offer to keep its schema, and ask for the same consent."
x-follows-from: [POS-62799, POS-84633]
---

# Scope

Prisma 6 projects with a provider that Prisma 7 supported, too, because the command goes only by the provider that the schema names. The consent covers the packages, too, so the project doesn't stay on Prisma 6: its scripts then call Prisma 7's command

# Presented in

* [Setting up a project](../../../design/subjects/command-line/setting-up-a-project.md)
