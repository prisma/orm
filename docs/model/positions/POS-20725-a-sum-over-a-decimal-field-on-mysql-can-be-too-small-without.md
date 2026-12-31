---
type: Position
description: "A `sum` over a decimal field on MySQL can be too small without an error if it needs more than 65 digits and the query groups rows."
---

# Scope

MySQL and MariaDB, for columns of more than 43 digits, such as a `Decimal` without arguments. Rows are grouped by `groupBy`, and on MariaDB also by an `include` over several parents. A total without grouping is always exact

# Presented in

* [Choosing a type](../../design/subjects/types-and-values/choosing-a-type.md)
