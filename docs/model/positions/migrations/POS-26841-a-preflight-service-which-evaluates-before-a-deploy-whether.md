---
type: Position
description: "A preflight service, which evaluates before a deploy whether a migration would fail, must come from a target, an extension or another general way to extend Prisma ORM, as an optional capability through which Prisma ORM hands it the migration and shows its result."
x-serves: [PRI-852760]
---

# Scope

Every preflight service, also the one of the Prisma platform, which gets no more access than any other extension. Prisma ORM has none itself

# Presented in

* [Writing an extension](../../../design/subjects/extensions/writing-an-extension.md)
* [Checking a migration before the deploy](../../../design/subjects/migrations/previewing.md)
* [ADR 365: The CLI and Prisma ORM provide no preflight service](../../../architecture%20docs/adrs/ADR%20365%20-%20The%20CLI%20and%20Prisma%20ORM%20provide%20no%20preflight%20service.md)
