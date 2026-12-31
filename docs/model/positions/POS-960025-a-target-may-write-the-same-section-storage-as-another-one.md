---
type: Position
description: "A target may write the same section `storage` as another one only if its database can run the migrations that the other one plans, and the other way round."
---

# Scope

Every target. It concerns one that takes over the types and the serializer of another, as MariaDB's does with MySQL's: `db migrate` then applies the migrations of the one on the database of the other

# Presented in

* [Databases](../../design/subjects/databases.md)
* [Adding a database](../../design/subjects/databases/adding-a-database.md)
