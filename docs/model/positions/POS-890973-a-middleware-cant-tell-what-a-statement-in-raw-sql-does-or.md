---
type: Position
description: "A middleware can't tell what a statement in raw SQL does or lacks, such as a condition or a limit, so a rule that it checks doesn't cover raw SQL."
x-follows-from: [POS-47896]
---

# Scope

Every statement on SQL databases that somebody has written as text. Prisma ORM doesn't report it. A middleware can still refuse every such statement. A query of the query builder that is put into a raw statement keeps its own tree there, and can be checked

# Presented in

* [Runtime and middleware](../../design/subjects/runtime-and-middleware.md)
