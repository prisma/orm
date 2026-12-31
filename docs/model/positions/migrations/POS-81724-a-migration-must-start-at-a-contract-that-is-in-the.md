---
type: Position
description: "A migration must start at a contract that is in the migration graph, or at the empty contract, and a command that would write another one must refuse."
x-follows-from: [ASM-959240]
---

# Scope

The application's contract space, in `migration plan` and `migration new`, whether the start comes from `--from`, the `db` ref or the ref after `--advance-ref`. The error is `MIGRATION.HASH_NOT_IN_GRAPH`. In the graph is each contract at which a migration on disk starts or ends, also if later migrations lead on from it. The only exception is `migration plan` on an empty graph, if the start comes from a ref

# Presented in

* [Changing a database](../../../design/subjects/migrations/changing-a-database.md)
* [Planning a migration](../../../design/subjects/migrations/planning.md)
* [ADR 218: A migration starts only at a contract in the migration graph](../../../architecture%20docs/adrs/ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md)
