---
type: Position
description: "The ORM client must refuse to update or delete without a filter."
x-serves: [PRI-245748]
x-follows-from: [POS-585516]
---

# Scope

Every update and delete on a collection in the ORM client. On SQL databases, one without `where` doesn't compile. On every database, one whose filter turns out empty is refused before anything is sent. To change every row, the author writes `where(all())`. In a write to related records inside another write, `updateAll` and `deleteAll` without `where` mean every related record

# Presented in

* [Queries](../../../design/subjects/queries.md)
* [The ORM client](../../../design/subjects/queries/orm-client.md)
