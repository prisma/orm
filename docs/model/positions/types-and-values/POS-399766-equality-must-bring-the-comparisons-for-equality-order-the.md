---
type: Position
description: "`equality` must bring the comparisons for equality, `order` the other comparisons and sorting, `boolean` the use as a condition, `numeric` arithmetic with `sum` and `avg`, and `textual` the functions for text such as `like`."
x-follows-from: [POS-68410]
---

# Scope

Every codec that declares the trait. The names are `eq` and `neq`, `gt`, `lt`, `gte`, `lte`, `asc` and `desc`, `and`, `or` and `not`, and for text also `ilike`. `sum` and `avg` exist only where the target declares them for the type

# Presented in

* [Adding a type](../../../design/subjects/types-and-values/adding-a-type.md)
