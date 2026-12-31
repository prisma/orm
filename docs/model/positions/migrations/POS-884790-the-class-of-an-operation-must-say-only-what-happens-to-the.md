---
type: Position
description: "The class of an operation must say only what happens to the data, and not who can read or write it."
x-follows-from: [POS-19262]
---

# Scope

Every operation on every target. One that disables row-level security has the class `widening`. The target decides by its structure whether it removes row-level security (POS-54708)

# Presented in

* [Planning a migration](../../../design/subjects/migrations/planning.md)
