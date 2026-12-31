---
type: Position
description: "Shared code may have an interface for targets only where databases really differ, and what only one database will ever need must stand only in its target."
x-serves: [PRI-852760]
x-follows-from: [POS-28075, POS-75993]
---

# Scope

Every interface between shared code and targets. Until a database really does it in another way, the framework or the family does it directly. If a second target comes to need what stands only in one, there is an interface for it. Once there is one, each target implements it

# Presented in

* [Principles](../../../design/principles.md)
* [Databases](../../../design/subjects/databases.md)
* [Adding a database](../../../design/subjects/databases/adding-a-database.md)
* [Packages and layering](../../../design/subjects/packages-and-layering.md)
