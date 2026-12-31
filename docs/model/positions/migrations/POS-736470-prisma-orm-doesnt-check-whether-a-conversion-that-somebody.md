---
type: Position
description: "Prisma ORM doesn't check whether a conversion that somebody has written into a migration keeps the values, so whoever reviews the migration has to."
---

# Scope

Every conversion that `migration plan --convert` leaves to the author, on every target. It also passes under `forbidden`.

# Presented in

* [The change policy and the data protection policy](../../../design/subjects/migrations/policies.md)
