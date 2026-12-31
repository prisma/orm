---
type: Position
description: "A new kind of failure that a program should be able to tell from others must get a code of its own."
x-follows-from: [POS-96068]
---

# Scope

Every such failure of Prisma ORM. Wrong arguments of a query can share `ORM.ARGUMENT_INVALID` and differ in the field `problem`

# Presented in

* [Writing an error or a warning](../../design/subjects/errors/writing-errors.md)
