---
type: Position
description: "Without `db.returning` in the contract, the query builder must have no method `returning()`."
x-serves: [PRI-318604]
x-follows-from: [POS-35885]
---

# Scope

The query builder on SQL databases. It can't add a second statement by itself, and TypeScript shows this while the author types

# Presented in

* [Principles](../../../design/principles.md)
* [Databases](../../../design/subjects/databases.md)
* [Adding a database](../../../design/subjects/databases/adding-a-database.md)
