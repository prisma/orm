---
type: Position
description: "An application may use the plan of a read of the ORM client only to look at it, and must not run it with `db.query`."
x-follows-from: [POS-771708]
---

# Scope

Plans from `.prepared.all().plan` on SQL databases, because `db.query` would return the rows of the database, and not the records that the ORM client makes from them. The SQL doesn't show what middleware would change

# Presented in

* [The ORM client](../../design/subjects/queries/orm-client.md)
