---
type: Position
description: "The runtime must compare the hash in a plan with the application's contract, and not run a plan that was built for another contract."
x-serves: [PRI-272052]
x-follows-from: [POS-700628]
---

# Scope

Every plan, also one from raw SQL or from a way to write queries that a package adds. A runtime that somebody else has written has to do the same. For a prepared statement, the design promises no such check when it is run: the caller has to name a runtime, connection or transaction for the same contract

# Presented in

* [Purpose](../../../design/purpose.md)
* [Principles](../../../design/principles.md)
* [Data contract](../../../design/subjects/data-contract.md)
* [Queries](../../../design/subjects/queries.md)
* [The ORM client](../../../design/subjects/queries/orm-client.md)
* [Plans, and new ways to write a query](../../../design/subjects/queries/plans.md)
* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
* [Extending the runtime](../../../design/subjects/runtime-and-middleware/extending.md)
