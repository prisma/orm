---
type: Position
description: "The driver of a database without `RETURNING` must report a key that the database generates as `insertId` in the result of the `INSERT`."
x-follows-from: [POS-50893]
---

# Scope

SQL databases, for an `INSERT` of one row. If the driver reports none, a call of the ORM client that needs the key fails, and its transaction is rolled back. For several rows, no driver can report the keys, so the ORM client refuses such a call before it runs if it needs them

# Presented in

* [Adding a database](../../design/subjects/databases/adding-a-database.md)
