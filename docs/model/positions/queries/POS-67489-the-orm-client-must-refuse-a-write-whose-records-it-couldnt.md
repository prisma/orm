---
type: Position
description: "The ORM client must refuse a write whose records it couldn't read back, before anything runs."
x-follows-from: [POS-30548]
---

# Scope

Writes that return records if the contract doesn't require `db.returning`, such as several new rows whose keys the database generates

# Presented in

* [The ORM client](../../../design/subjects/queries/orm-client.md)
