---
type: Position
description: "To stop a deploy to a database that doesn't satisfy the contract, a team must run `db verify`, because the runtime only warns."
x-follows-from: [POS-35519]
---

# Scope

Every team that wants a deploy to stop in this case. The runtime has no strict mode for it

# Presented in

* [Data contract](../../design/subjects/data-contract.md)
* [Migrations](../../design/subjects/migrations.md)
* [Running a migration](../../design/subjects/migrations/running.md)
