---
type: Position
description: "If an error about a wrong value or type has no visible cause, a team should look for a second copy of a platform package, because such an error doesn't name the copy."
x-follows-from: [POS-42555]
---

# Scope

Every application with two copies: one that is type-checked doesn't compile, and otherwise a value such as a `vector` is refused when it is used. The `prisma` tool is the exception, because its error names both copies (POS-92231)

# Presented in

* [Prisma ORM's npm packages](../../../design/subjects/packages-and-layering/npm-packages.md)
