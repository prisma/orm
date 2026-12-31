---
type: Position
description: "`@default` must never name a function that the client runs: a generated value is written with `@onCreate` or `@onUpdate`."
x-follows-from: [ASM-990893]
---

# Scope

Every contract source for Prisma 8. `@default(now())` is the function of the database, and `@default(uuid())` is refused with a message that names `@onCreate(uuid())`

# Presented in

* [Types and values](../../../design/subjects/types-and-values.md)
* [Generated values](../../../design/subjects/types-and-values/generated-values.md)
