---
type: Position
description: "The ORM client must load related records in the same statement as their parents if the contract lists the capabilities `db.jsonAgg`, `db.outerReferencesInDerivedTables` and `db.jsonAggWithoutTruncation`."
x-follows-from: [POS-38730]
---

# Scope

Every read with `include` on SQL databases. A subquery for each relation collects the related rows as JSON. If the contract lacks one of the three, there is one query for each relation

# Presented in

* [Queries](../../../design/subjects/queries.md)
* [The ORM client](../../../design/subjects/queries/orm-client.md)
