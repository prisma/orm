---
type: Position
description: "A codec must refuse a value that its application value can't represent."
---

# Scope

Every codec. One that reads integers as a JavaScript `number`, for example, refuses an integer beyond 2^53 − 1. There are two exceptions. A codec for a JavaScript `Date` refuses digits below a millisecond in a default, but drops them when it reads a row. And numbers inside a JSON document become a JavaScript `number`, which can round them

# Presented in

* [Adding a type](../../../design/subjects/types-and-values/adding-a-type.md)
* [Choosing a type](../../../design/subjects/types-and-values/choosing-a-type.md)
