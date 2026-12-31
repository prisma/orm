---
type: Position
description: "If the ORM client can't load related records in the same statement, it must load each relation with a query of its own, for all parents together."
x-follows-from: [POS-50893]
---

# Scope

Reads with `include` on SQL databases whose contract lacks one of the three capabilities for one statement. If there are very many parents, a relation takes several statements. A prepared read with `include` is refused instead, because it is one statement

# Presented in

* [Databases](../../../design/subjects/databases.md)
* [Capabilities](../../../design/subjects/databases/capabilities.md)
* [Queries](../../../design/subjects/queries.md)
* [The ORM client](../../../design/subjects/queries/orm-client.md)
