---
type: Position
description: "What builds plans must not run them."
x-follows-from: [POS-54834, POS-99491]
---

# Scope

The query builder, raw SQL and every way to write queries that a package adds. The ORM client has a plan built and then gives it to the runtime. A package may offer such a call that does both, too

# Presented in

* [Packages and layering](../../../design/subjects/packages-and-layering.md)
* [Plans, and new ways to write a query](../../../design/subjects/queries/plans.md)
