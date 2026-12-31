---
type: Position
description: "An application with writes that take several statements needs a driver that can keep a transaction open."
x-follows-from: [POS-91882]
---

# Scope

SQL databases, for example an upsert on MySQL, for which the ORM client asks for a transaction. No document says what happens to such writes with another driver

# Presented in

* [Databases](../../design/subjects/databases.md)
* [Adding a database](../../design/subjects/databases/adding-a-database.md)
