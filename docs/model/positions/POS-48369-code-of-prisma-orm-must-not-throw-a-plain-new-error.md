---
type: Position
description: "Code of Prisma ORM must not throw a plain `new Error('…')`."
x-follows-from: [POS-96068]
---

# Scope

All code except tests. `TypeError` and `RangeError` are allowed for what they mean in JavaScript

# Presented in

* [Writing an error or a warning](../../design/subjects/errors/writing-errors.md)
