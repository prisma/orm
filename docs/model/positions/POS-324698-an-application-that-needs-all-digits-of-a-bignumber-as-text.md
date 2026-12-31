---
type: Position
description: "An application that needs all digits of a `BigNumber` as text must call `toFixed()`, because `toString()` and `JSON.stringify` write very large and very small numbers with an exponent."
x-follows-from: [POS-69697]
---

# Scope

Every value of a `Decimal` field that is read as a `BigNumber`. The other two write `1e+21`, for example

# Presented in

* [Choosing a type](../../design/subjects/types-and-values/choosing-a-type.md)
