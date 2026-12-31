---
type: Position
description: "The applications in a monorepo should be on the same release of Prisma ORM."
x-follows-from: [POS-42555]
---

# Scope

Monorepos that use npm, or Bun in its hoisted mode, because one of the applications can otherwise get two copies. Other package managers give each application one copy

# Presented in

* [Prisma ORM's npm packages](../../design/subjects/packages-and-layering/npm-packages.md)
