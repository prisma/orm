---
type: Position
description: "A middleware that answers an insert whose key the database generates has to supply this key as `insertId`."
x-follows-from: [POS-35400, POS-500072]
---

# Scope

Inserts of one row by the ORM client on a SQL database, if the contract doesn't require `db.returning`. Otherwise the call fails

# Presented in

* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
