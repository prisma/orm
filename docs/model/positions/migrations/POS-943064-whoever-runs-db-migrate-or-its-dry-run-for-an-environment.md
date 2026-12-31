---
type: Position
description: "Whoever runs `db migrate` or its dry run for an environment should name the ref of the environment after `--to`, and not the hash of the same contract."
x-follows-from: [POS-30677, POS-63024]
---

# Scope

Every environment that has a ref. Only with the ref does the command look at the data invariants that it requires and the policies that it declares

# Presented in

* [The commands for migrations](../../../design/subjects/migrations/commands.md)
