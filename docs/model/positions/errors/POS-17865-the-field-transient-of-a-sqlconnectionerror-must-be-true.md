---
type: Position
description: "The field `transient` of a `SqlConnectionError` must be `true` only if another attempt might succeed."
x-follows-from: [POS-79865]
---

# Scope

Every SQL database. Whether a second attempt is safe is for the application to decide

# Presented in

* [Errors](../../../design/subjects/errors.md)
