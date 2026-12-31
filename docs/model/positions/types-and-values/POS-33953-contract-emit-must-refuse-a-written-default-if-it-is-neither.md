---
type: Position
description: "`contract emit` must refuse a written default if it is neither a value of the column's type nor of a type for which this type has a cast, or if the value doesn't fit."
---

# Scope

Every default that is written as a value: it is refused, and not rounded, such as `@default(0.005)` on a column with two digits. The exception is a floating-point column such as `Float`, which takes the nearest number that it can hold, and refuses only one that is out of its range. An expression with the tag `sql` isn't compared with the type of the column, but its text has to pass the checks for defaults

# Presented in

* [Types and values](../../../design/subjects/types-and-values.md)
* [How a default is written and stored](../../../design/subjects/types-and-values/values-in-the-contract.md)
