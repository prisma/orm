---
type: Position
description: "If the contract doesn't list a capability, the ORM client must do what was asked in another way, where there is one."
x-serves: [PRI-318604]
x-follows-from: [POS-35885, POS-89958]
---

# Scope

Every call of the ORM client that would use the capability, such as a query of its own for each relation. The contract settles the way before the call, and it never depends on whether something has failed, so this is no silent fallback. Where there is no other way, the feature is refused

# Presented in

* [Principles](../../../design/principles.md)
* [Data contract](../../../design/subjects/data-contract.md)
* [Databases](../../../design/subjects/databases.md)
* [Adding a database](../../../design/subjects/databases/adding-a-database.md)
* [Queries](../../../design/subjects/queries.md)
* [The ORM client](../../../design/subjects/queries/orm-client.md)
