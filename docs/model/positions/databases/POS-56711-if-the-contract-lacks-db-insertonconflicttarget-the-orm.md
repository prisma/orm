---
type: Position
description: "If the contract lacks `db.insertOnConflictTarget`, the ORM client must refuse an `upsert` when another unique key than the named one could be taken."
x-follows-from: [ASM-523353, POS-35885]
---

# Scope

Every SQL database, whether it lacks the capability, as MySQL and MariaDB do, or the author has left it out. A key that the database generates can't be taken. The ORM client knows only the unique indexes that the contract lists

# Presented in

* [Databases](../../../design/subjects/databases.md)
* [MySQL and MariaDB](../../../design/subjects/databases/mysql-and-mariadb.md)
* [The ORM client](../../../design/subjects/queries/orm-client.md)
