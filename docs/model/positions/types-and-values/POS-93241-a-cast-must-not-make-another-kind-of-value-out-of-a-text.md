---
type: Position
description: "A cast must not make another kind of value out of a text."
---

# Scope

Every cast, so a date column on PostgreSQL doesn't take a date in quotes. Types whose values are text take text in quotes. So do decimals on MySQL, MariaDB and SQLite, as in `@default("12.50")`, and calendar dates on MongoDB

# Presented in

* [How a default is written and stored](../../../design/subjects/types-and-values/values-in-the-contract.md)
