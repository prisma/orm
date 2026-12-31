---
type: Position
description: "A model, field or enum value that keeps its name in the contract source must be treated as the same one, also if its name or value in the database is another now."
x-serves: [PRI-206706]
---

# Scope

Storage that Prisma manages, in `migration plan`, and in `db update` if the repository has the contract that the signature names. The table, column or value is renamed or replaced without a question, unless something else shares the storage and isn't renamed, or the planner can't do it safely (POS-33430). A model that moves to another namespace is another model. The planner for MySQL and MariaDB plans no rename, but a drop and a create, about which the command asks

# Presented in

* [Changing a database](../../design/subjects/migrations/changing-a-database.md)
* [The planner and the runner](../../design/subjects/migrations/planner-and-runner.md)
* [Planning a migration](../../design/subjects/migrations/planning.md)
* [Running a migration](../../design/subjects/migrations/running.md)
