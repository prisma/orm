---
type: Position
description: "`db init`, `db update` and `db migrate` must move the application's `db` ref to the contract with which they have signed the database if the connection comes from `prisma.config.ts`."
x-follows-from: [POS-13214]
---

# Scope

Successful runs outside CI, without `--db`, `--advance-ref` and `--no-advance-ref`. A run that ends at the empty contract leaves `db` as it is, and if the ref can't be written, the run only warns (POS-34483)

# Presented in

* [The planner and the runner](../../design/subjects/migrations/planner-and-runner.md)
* [Refs](../../design/subjects/migrations/refs.md)
