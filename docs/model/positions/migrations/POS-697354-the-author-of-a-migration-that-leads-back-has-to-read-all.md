---
type: Position
description: "The author of a migration that leads back has to read all its operations, and add by hand what turns converted values back."
x-follows-from: [POS-70927, POS-257293]
---

# Scope

Every target. `migration plan` asks only about a loss, and the contracts don't say what an earlier migration did to the values, such as kilograms that it turned into grams

# Presented in

* [Changing a database](../../../design/subjects/migrations/changing-a-database.md)
