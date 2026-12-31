---
type: Position
description: "`prisma` must refuse the commands of Prisma ORM if it has a copy of their packages beside the application's, and its error must name both copies and say how to get to a single one."
x-follows-from: [POS-42555]
---

# Scope

Every project, also if both copies have the same version, because Prisma ORM doesn't recognize the values in a config that another copy has made

# Presented in

* [Setting up a project](../../../design/subjects/command-line/setting-up-a-project.md)
* [Writing a command](../../../design/subjects/command-line/writing-a-command.md)
* [Prisma ORM's npm packages](../../../design/subjects/packages-and-layering/npm-packages.md)
