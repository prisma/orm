---
type: Position
description: "`db migrate` must refuse, before it runs an operation, if no path of migrations leads from the contract in the signature to the target, and name the `migration plan` that is missing."
x-follows-from: [POS-35999, POS-75084]
---

# Scope

The application's contract space, on every target, also in a dry run. This happens, for example, if two branches were merged and nobody has planned a migration to their common contract. If the signature names a contract that is not in the graph at all, POS-62109 applies

# Presented in

* [Migrations](../../../design/subjects/migrations.md)
* [Running a migration](../../../design/subjects/migrations/running.md)
* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
