---
type: Position
description: "`db verify` and migrations must compare a default as a value that the codec of the column has read, and not as text."
---

# Scope

Defaults that are values, on SQL databases. The codec reads the default that the database reports, and also the one in the contract if the same value can otherwise stand there in another form: `1.50` and `1.5` are the same default for a field that is read as a `BigNumber`. If the field is read as text, they differ in a `numeric` without a scale. If it is read as a JavaScript `Date`, a difference below a millisecond isn't reported. `migration plan` can compare two contracts without a database

# Presented in

* [How a default is written and stored](../../../design/subjects/types-and-values/values-in-the-contract.md)
