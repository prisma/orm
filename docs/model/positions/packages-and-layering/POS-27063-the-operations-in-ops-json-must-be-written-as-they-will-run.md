---
type: Position
description: "The operations in `ops.json` must be written as they will run, so that nothing is left to be worked out during the run."
x-follows-from: [POS-52617]
---

# Scope

Every migration on every target. What depends on the contract or on the version of Prisma ORM is worked out when `migration.ts` runs

# Presented in

* [Structures that recur in the code](../../../design/subjects/packages-and-layering/recurring-structures.md)
