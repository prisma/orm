---
type: Position
description: "A write of the ORM client must refuse what it would otherwise have to ignore."
x-serves: [PRI-318604]
---

# Scope

Every write of the ORM client on SQL databases, such as `updateAll` or `deleteAll` after `limit(10)`, because the statement can't limit the rows that it changes. An order is accepted before a write such as `updateAll` or `create`, because it doesn't change which rows are written

# Presented in

* [The ORM client](../../../design/subjects/queries/orm-client.md)
