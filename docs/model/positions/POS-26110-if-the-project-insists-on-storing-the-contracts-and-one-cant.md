---
type: Position
description: "If the project insists on storing the contracts and one can't be stored, a run must refuse before it runs a migration of the project."
---

# Scope

`db.ledgerContracts: true`, in `db migrate`, `db init` and `db update`. Prisma's own tables may have been brought up to date before, except on a target that can't store contracts at all

# Presented in

* [Running a migration](../../design/subjects/migrations/running.md)
