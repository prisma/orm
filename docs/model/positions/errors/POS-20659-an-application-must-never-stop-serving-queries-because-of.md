---
type: Position
description: "An application must never stop serving queries because of the contract signature."
---

# Scope

Every client. The commands are another matter: `db verify`, `db sign` and `db migrate` stop if they can't read the signature

# Presented in

* [Principles](../../../design/principles.md)
* [Data contract](../../../design/subjects/data-contract.md)
* [Errors](../../../design/subjects/errors.md)
* [Migrations](../../../design/subjects/migrations.md)
* [Running a migration](../../../design/subjects/migrations/running.md)
* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
