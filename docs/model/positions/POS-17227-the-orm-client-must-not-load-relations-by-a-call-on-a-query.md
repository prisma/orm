---
type: Position
description: "The ORM client must not load relations by a call on a query, as `findUnique(...).posts()` does in Prisma 7."
---

# Scope

Every query in the ORM client, because this belongs to the query style of Prisma 7. Related records are loaded with `include`

# Presented in

* [ADR 298: Prisma 8 has no fluent relation API](../../architecture%20docs/adrs/ADR%20298%20-%20Prisma%208%20has%20no%20fluent%20relation%20API.md)
