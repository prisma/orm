---
type: Position
description: "The comparison of the schema at the end of a run must be the one that `db verify` makes without `--strict`."
x-follows-from: [POS-102379]
---

# Scope

`db migrate`, on every target. So tables, columns, constraints and indexes that the contract doesn't mention are passed over

# Presented in

* [The planner and the runner](../../design/subjects/migrations/planner-and-runner.md)
* [Checking a migration before the deploy](../../design/subjects/migrations/previewing.md)
* [Running a migration](../../design/subjects/migrations/running.md)
* [Verifying and signing a database](../../design/subjects/migrations/verifying.md)
