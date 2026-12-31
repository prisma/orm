---
type: Position
description: "A command that moves a ref must check the name of the ref, and that `contract.d.ts` can be generated for its snapshot, before it changes the user's schema."
---

# Scope

`db init`, `db update`, `db migrate` and `db sign`. No check is necessary if the snapshot store has the contract already. The Prisma contract space may have been brought up to date before. That a ref or snapshot can't be written is found only afterwards

# Presented in

* [Refs](../../design/subjects/migrations/refs.md)
