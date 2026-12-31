---
type: Position
description: "Advice on a required field without a value for existing rows must not offer a default in the contract."
---

# Scope

Every target, in every command that gives this advice. One value for all rows would break a unique field or a key, and a default doesn't fill rows that hold `NULL`

# Presented in

* [Planning a migration](../../design/subjects/migrations/planning.md)
