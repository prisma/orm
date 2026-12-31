---
type: Position
description: "No contract in the migration graph is privileged and no path is the canonical history, so a command must be able to work on a graph of any shape."
---

# Scope

Every command that finds a path. A graph may have forks, cycles, several ends, no root or several, and contracts whose migration was deleted. An environment can start at any contract in the graph. `migration check` reports a migration whose start no migration reaches, except the empty contract

# Presented in

* [Changing a database](../../design/subjects/migrations/changing-a-database.md)
* [Planning a migration](../../design/subjects/migrations/planning.md)
