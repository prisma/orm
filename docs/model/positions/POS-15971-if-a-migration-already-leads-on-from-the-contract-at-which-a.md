---
type: Position
description: "If a migration already leads on from the contract at which a plan starts, `migration plan` must go on and warn that the graph forks."
---

# Scope

Plans without `--from` that start at the contract of the `db` ref, with the warning `MIGRATION.PLAN_ORIGIN_FORKS`. A migration that starts and ends at this contract doesn't count

# Presented in

* [Planning a migration](../../design/subjects/migrations/planning.md)
