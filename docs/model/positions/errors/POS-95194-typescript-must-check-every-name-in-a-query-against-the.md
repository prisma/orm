---
type: Position
description: "TypeScript must check every name in a query against the contract."
x-serves: [PRI-245748, PRI-272052]
x-follows-from: [POS-71620]
---

# Scope

Queries in the ORM client and the query builder on SQL databases. In raw SQL, a wrong name shows only when the statement runs

# Presented in

* [Principles](../../../design/principles.md)
* [Data contract](../../../design/subjects/data-contract.md)
* [Errors](../../../design/subjects/errors.md)
* [Migrations](../../../design/subjects/migrations.md)
* [Running a migration](../../../design/subjects/migrations/running.md)
* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
* [Queries](../../../design/subjects/queries.md)
