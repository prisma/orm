---
type: Position
description: "For the same two contracts, the same flags and the same answers to its questions, `migration plan` must plan the same operations, on whichever computer it runs."
x-follows-from: [POS-821375]
---

# Scope

The application's contract space, on every target. Only the date in `migration.json` differs, and with it the migration hash. Without `--from` and `--advance-ref`, the ref `db` decides which contract is the first one

# Presented in

* [Planning a migration](../../../design/subjects/migrations/planning.md)
