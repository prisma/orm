---
type: Position
description: "Before a team updates Prisma ORM, it should look at which releases its extensions accept, and update an extension that accepts only one release together with the packages of Prisma ORM."
x-follows-from: [POS-25242, POS-48633]
---

# Scope

Every application with extensions. Those of other authors choose their range themselves, and one that uses an unfinished package, as an extension for SQLite does at release 8.0, accepts this package only from one release

# Presented in

* [Prisma ORM's npm packages](../../../design/subjects/packages-and-layering/npm-packages.md)
