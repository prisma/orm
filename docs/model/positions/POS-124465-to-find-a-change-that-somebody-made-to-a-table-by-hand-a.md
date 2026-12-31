---
type: Position
description: "To find a change that somebody made to a table by hand, a team has to run `db verify`."
x-follows-from: [POS-66590]
---

# Scope

Every target. The client compares only the contract signature, which such a change doesn't touch.

# Presented in

* [Principles](../../design/principles.md)
* [Migrations](../../design/subjects/migrations.md)
* [Verifying and signing a database](../../design/subjects/migrations/verifying.md)
* [Runtime and middleware](../../design/subjects/runtime-and-middleware.md)
* [ADR 364: Prisma ORM does not use a shadow database](../../architecture%20docs/adrs/ADR%20364%20-%20Prisma%20ORM%20does%20not%20use%20a%20shadow%20database.md)
