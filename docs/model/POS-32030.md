---
type: Position
description: "An extension must bring a function that builds the SQL expression of an aggregate whose name isn't `count`, `sum`, `avg`, `min` or `max`, and Prisma ORM must refuse the aggregate without it."
---

# Scope

Every such aggregate on SQL databases. For the five names, the function is optional
