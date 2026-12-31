---
type: Position
description: "If an amount of the type `money` arrives in another form than `$1,234.56`, reading it must fail with an error that says what has to be set."
---

# Scope

PostgreSQL. `-$1,234.56` and a plain number such as `12.50` can be read, too

# Presented in

* [Choosing a type](../../../design/subjects/types-and-values/choosing-a-type.md)
* [How a default is written and stored](../../../design/subjects/types-and-values/values-in-the-contract.md)
