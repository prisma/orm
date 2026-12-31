---
type: Position
description: "A team must be able to use a column type that no package knows, with `Raw` and the name that the database itself prints for the type, and Prisma ORM must create and verify the column."
x-serves: [PRI-759160]
---

# Scope

SQL databases, such as `` Raw(sql`circle`) `` on PostgreSQL, and there `integer`, not `int4`. On MySQL and MariaDB, `include` can't load such a column yet

# Presented in

* [Principles](../../../design/principles.md)
* [Glossary](../../../design/glossary.md)
* [Extensions](../../../design/subjects/extensions.md)
* [Types and values](../../../design/subjects/types-and-values.md)
* [Adding a type](../../../design/subjects/types-and-values/adding-a-type.md)
* [Choosing a type](../../../design/subjects/types-and-values/choosing-a-type.md)
