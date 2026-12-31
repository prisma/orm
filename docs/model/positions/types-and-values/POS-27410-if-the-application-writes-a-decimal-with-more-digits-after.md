---
type: Position
description: "If the application writes a decimal with more digits after the point than the column has, the database rounds it, and Prisma ORM doesn't refuse it."
---

# Scope

PostgreSQL, MySQL and MariaDB. On MySQL and MariaDB, the codec refuses a value with more than 30 digits after the point, or fewer if the column has more than 35 digits before it. A default with too many digits is refused on all of them

# Presented in

* [Types and values](../../../design/subjects/types-and-values.md)
* [Adding a type](../../../design/subjects/types-and-values/adding-a-type.md)
* [Choosing a type](../../../design/subjects/types-and-values/choosing-a-type.md)
