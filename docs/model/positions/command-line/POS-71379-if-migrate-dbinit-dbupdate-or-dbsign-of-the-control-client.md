---
type: Position
description: "If `migrate`, `dbInit`, `dbUpdate` or `dbSign` of the control client can't do its work, it must return its error in a result, and not throw it."
---

# Scope

These four functions. Thrown are a failure of `connect()`, a call before `connect()`, a missing driver, and a bug in Prisma ORM. `bringPrismaContractSpaceUpToDate` throws its errors, too

# Presented in

* [Command line](../../../design/subjects/command-line.md)
* [Errors](../../../design/subjects/errors.md)
