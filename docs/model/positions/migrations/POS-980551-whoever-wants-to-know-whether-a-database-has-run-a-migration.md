---
type: Position
description: "Whoever wants to know whether a database has run a migration has to look at its contract signature, and not at the ledger."
x-follows-from: [POS-84180, POS-342409]
---

# Scope

Every target. The signature shows the contract, for example with `migration status`, and the data invariants, which show it for a migration that changes only data. `db sign` and `db update` can bring a database past a migration that it never ran. If nobody can look, the team assumes that production has run everything on the main branch

# Presented in

* [The files of a migration](../../../design/subjects/migrations/migration-files.md)
