---
type: Position
description: "To stop a deploy to a database that doesn't satisfy the contract, a team must run `db verify` after `db migrate`, because the runtime only warns."
x-follows-from: [POS-35519, POS-164557]
x-serves: [PRI-245748]
---

# Scope

Every team that wants a deploy to stop in this case, also if `db migrate` has succeeded. If somebody has forgotten to change the ref, `db migrate --to <ref>` finds nothing to run, and only `db verify` notices that the database isn't at the contract of the code. The runtime has no strict mode for it

# Presented in

* [Data contract](../../design/subjects/data-contract.md)
* [Migrations](../../design/subjects/migrations.md)
* [Running a migration](../../design/subjects/migrations/running.md)
* [Verifying and signing a database](../../design/subjects/migrations/verifying.md)
