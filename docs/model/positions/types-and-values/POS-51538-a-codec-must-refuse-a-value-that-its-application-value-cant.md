---
type: Position
description: "A codec must refuse a value that its application value can't represent."
---

# Scope

Every codec. One that reads integers as a JavaScript `number`, for example, refuses an integer beyond 2^53 − 1. There are two exceptions. A codec for a JavaScript `Date` refuses digits below a millisecond in a default, but drops them when it reads a row (POS-85659). And on SQL databases, numbers inside a JSON document can be rounded (POS-477986)

# Presented in

* [Types and values](../../../design/subjects/types-and-values.md)
* [Adding a type](../../../design/subjects/types-and-values/adding-a-type.md)
