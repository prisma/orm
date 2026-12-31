---
type: Position
description: "The ORM client must decide from the call and the contract alone which statements it sends, and try nothing out in the database."
x-serves: [PRI-318604]
x-follows-from: [POS-39994]
---

# Scope

Every read and write of the ORM client on SQL databases. The number of statements can still depend on the data, for example if an `include` loads each relation with a query of its own and there are very many parents (POS-85905)

# Presented in

* [Principles](../../../design/principles.md)
* [Databases](../../../design/subjects/databases.md)
* [Capabilities](../../../design/subjects/databases/capabilities.md)
* [MySQL and MariaDB](../../../design/subjects/databases/mysql-and-mariadb.md)
* [Queries](../../../design/subjects/queries.md)
* [The ORM client](../../../design/subjects/queries/orm-client.md)
