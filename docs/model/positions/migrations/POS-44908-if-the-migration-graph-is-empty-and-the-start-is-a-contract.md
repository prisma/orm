---
type: Position
description: "If the migration graph is empty and the start is a contract with a snapshot, `migration plan` must first write a migration from the empty contract to this start, and then, if the target is another contract, one from there to the target."
---

# Scope

The application's contract space, if the start comes from a ref, such as `db`. A hash as the start is refused as long as there are no migrations. `migration new` refuses instead of writing the first migration, unless `--from @empty` is passed

# Presented in

* [Changing a database](../../../design/subjects/migrations/changing-a-database.md)
* [Planning a migration](../../../design/subjects/migrations/planning.md)
* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
* [ADR 218: A migration starts only at a contract in the migration graph](../../../architecture%20docs/adrs/ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md)
