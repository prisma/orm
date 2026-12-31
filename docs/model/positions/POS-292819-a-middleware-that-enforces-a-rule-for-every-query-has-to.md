---
type: Position
description: "A middleware that enforces a rule for every query has to check the statements, and not the calls of the ORM client."
x-follows-from: [POS-73758]
---

# Scope

Every such middleware on SQL databases, because a query of the query builder or in raw SQL has no call of the ORM client above it. Of raw SQL, it sees only the text (POS-890973). If another middleware answers a call of the ORM client, there are no statements, and the rule isn't checked for it (POS-90082)

# Presented in

* [Writing a middleware](../../design/subjects/runtime-and-middleware/writing-middleware.md)
