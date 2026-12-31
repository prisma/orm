---
type: Position
description: "If a value from the database can't be converted, the preview of the value in the error must be at most a short piece of it."
---

# Scope

Every value that is read from the database. This isn't a promise that the error contains nothing else of the value: its text and the original error in `cause` can quote it

# Presented in

* [Errors](../../../design/subjects/errors.md)
