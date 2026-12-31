---
type: Position
description: "It must be possible to add a database without changing the framework."
x-serves: [PRI-954905]
x-follows-from: [POS-25005]
---

# Scope

Every database. If it has the data model and query language of a family, the family stays as it is, too, and only a target is added. Otherwise it also needs a family. The framework changes only if the database differs in a way that nobody has met before. What is done then is POS-596063

# Presented in

* [Principles](../../../design/principles.md)
* [Databases](../../../design/subjects/databases.md)
* [Adding a database](../../../design/subjects/databases/adding-a-database.md)
* [Adding a family of databases](../../../design/subjects/databases/adding-a-family.md)
* [Packages and layering](../../../design/subjects/packages-and-layering.md)
