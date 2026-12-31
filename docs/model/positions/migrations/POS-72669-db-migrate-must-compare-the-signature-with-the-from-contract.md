---
type: Position
description: "`db migrate` must compare the signature with the `from`-contract of each migration before it runs the migration, stop if they differ, and write the `to`-contract into the signature after it."
x-serves: [PRI-272052]
---

# Scope

Every migration on the path, in each contract space, on every target. A contract space without a signature counts as satisfying only the empty contract. After the last migration, it writes the signature only once the schema has been compared (POS-43362), except in the Prisma contract space

# Presented in

* [Principles](../../../design/principles.md)
* [Glossary](../../../design/glossary.md)
* [Data contract](../../../design/subjects/data-contract.md)
* [Migrations](../../../design/subjects/migrations.md)
* [The planner and the runner](../../../design/subjects/migrations/planner-and-runner.md)
* [Running a migration](../../../design/subjects/migrations/running.md)
