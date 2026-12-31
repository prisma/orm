---
type: Position
description: "The runner must depend on interfaces, and never on the driver of one database."
x-serves: [PRI-831913]
---

# Scope

Every target. The adapter of a target brings the code behind these interfaces: it runs the operations in the database, reads the schema, and reads and writes the signature, the policies and the ledger

# Presented in

* [The planner and the runner](../../design/subjects/migrations/planner-and-runner.md)
