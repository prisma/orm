---
type: Position
description: "The ORM client must refuse a filter with a value that is `undefined`: TypeScript reports it where the types show it, and otherwise the call fails before anything is sent."
x-serves: [PRI-245748]
x-follows-from: [POS-585516]
---

# Scope

Every filter in the ORM client, for a read, an update or a delete. `null` is no such value and means "has no value". A value that is required has to be checked before the query. A condition that is optional is written with `with`, and on SQL databases, `optionalFilters` does this for several equality conditions

# Presented in

* [Errors](../../../design/subjects/errors.md)
* [Queries](../../../design/subjects/queries.md)
* [The ORM client](../../../design/subjects/queries/orm-client.md)
