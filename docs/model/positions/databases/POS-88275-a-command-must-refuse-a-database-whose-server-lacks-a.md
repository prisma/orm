---
type: Position
description: "A command must refuse a database whose server lacks a capability that the contract requires, before it runs the first operation on the user's schema."
x-serves: [PRI-272052]
x-follows-from: [POS-74677]
---

# Scope

`db migrate`, `db init`, `db update` and `db sign`, on every SQL database and for every contract space. `db migrate --dry-run` doesn't check it (POS-79473)

# Presented in

* [Data contract](../../../design/subjects/data-contract.md)
* [Databases](../../../design/subjects/databases.md)
* [Adding a database](../../../design/subjects/databases/adding-a-database.md)
* [Capabilities](../../../design/subjects/databases/capabilities.md)
* [The planner and the runner](../../../design/subjects/migrations/planner-and-runner.md)
* [Running a migration](../../../design/subjects/migrations/running.md)
* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
* [Supported platforms](../../../design/subjects/supported-platforms.md)
