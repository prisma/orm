---
type: Position
description: "If the start of a new migration is outside the migration graph, no command may write the missing migration to it without being asked."
---

# Scope

The application's contract space. The only exception is `migration plan` on an empty graph

# Presented in

* [ADR 218: A migration starts only at a contract in the migration graph](../../../architecture%20docs/adrs/ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md)
