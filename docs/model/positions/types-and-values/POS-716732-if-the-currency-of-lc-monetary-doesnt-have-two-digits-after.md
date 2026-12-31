---
type: Position
description: "If the currency of `lc_monetary` doesn't have two digits after the point, the database can store an amount wrongly without an error, and correcting the setting afterwards changes how the existing rows are read."
---

# Scope

PostgreSQL, for columns of the type `money`, for example with the Japanese yen

# Presented in

* [Choosing a type](../../../design/subjects/types-and-values/choosing-a-type.md)
* [How a default is written and stored](../../../design/subjects/types-and-values/values-in-the-contract.md)
