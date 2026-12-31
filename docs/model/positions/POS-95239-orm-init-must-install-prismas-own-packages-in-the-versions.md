---
type: Position
description: "`orm init` must install Prisma's own packages in the versions that were released together with the running command, and not simply the latest."
x-follows-from: [POS-42555]
---

# Scope

Every package of Prisma ORM 8 that the command adds, and `prisma` itself. If the facade was built for another release and doesn't accept such a version, the command asks for the range that the facade names. If the project already lists a package that the facade requires, the command leaves this line and warns if it doesn't fit. A facade from somebody else has versions of its own, and the package manager chooses one. The packages of Prisma 7 in a project that keeps its schema stay at version 7

# Presented in

* [Setting up a project](../../design/subjects/command-line/setting-up-a-project.md)
