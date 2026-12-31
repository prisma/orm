---
type: Position
description: "The parameters of a data type must limit its values, and not make a new type."
---

# Scope

Every data type with a name of its own, so `numeric(10,2)` is still `numeric`. A column with other parameters still differs for `db verify` and migrations. For a raw column and a native enum type of PostgreSQL, the parameter is the name of the database's type

# Presented in

* [How a default is written and stored](../../../design/subjects/types-and-values/values-in-the-contract.md)
