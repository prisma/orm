---
type: Position
description: "Code of Prisma ORM must not throw a plain `new Error('…')`."
---

# Scope

All code except tests. `TypeError` and `RangeError` are allowed for what they mean in JavaScript
