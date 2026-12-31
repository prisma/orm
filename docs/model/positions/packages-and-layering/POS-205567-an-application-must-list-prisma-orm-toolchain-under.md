---
type: Position
description: "An application must list `@prisma/orm-toolchain` under `dependencies`, and not under `devDependencies`."
x-follows-from: [POS-13140]
---

# Scope

Every application with a facade, because its config imports the facade, which needs the toolchain, and so do the SQL family and the target

# Presented in

* [Prisma ORM's npm packages](../../../design/subjects/packages-and-layering/npm-packages.md)
