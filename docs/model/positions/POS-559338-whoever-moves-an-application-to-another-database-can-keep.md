---
type: Position
description: "Whoever moves an application to another database can keep its migrations only if both targets write the same section `storage` into the contract."
x-follows-from: [POS-960025]
---

# Scope

MySQL's and MariaDB's do. The migrations for another SQL database, or for MongoDB, don't fit

# Presented in

* [Databases](../../design/subjects/databases.md)
* [Adding a database](../../design/subjects/databases/adding-a-database.md)
