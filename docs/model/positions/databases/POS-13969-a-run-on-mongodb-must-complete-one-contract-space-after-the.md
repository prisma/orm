---
type: Position
description: "A run on MongoDB must complete one contract space after the other, and write its signature after each migration, after the last one only once the schema is checked."
x-follows-from: [ASM-503312]
---

# Scope

The contract spaces of the application and of each extension with collections of its own. If a later one fails, the earlier ones stay, and the next run skips them

# Presented in

* [MongoDB](../../../design/subjects/databases/mongodb.md)
