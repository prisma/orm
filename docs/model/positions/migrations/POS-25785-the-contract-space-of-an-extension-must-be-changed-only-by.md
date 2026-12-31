---
type: Position
description: "The contract space of an extension must be changed only by the migrations that the extension brings, up to its newest contract."
x-follows-from: [POS-54113]
---

# Scope

`db migrate`, `db init` and `db update`. The last two do so also if the change policy permits only `reconcile`, but refuse a migration with an operation of a class that they don't allow: `db init` allows only additive ones, and `db update` none of the class `data`, such as data transforms. An extension that ships no migrations, because Prisma changes nothing that it declares, is only signed

# Presented in

* [Migrations](../../../design/subjects/migrations.md)
* [Changing a database](../../../design/subjects/migrations/changing-a-database.md)
* [Contract spaces](../../../design/subjects/migrations/contract-spaces.md)
* [The planner and the runner](../../../design/subjects/migrations/planner-and-runner.md)
* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
