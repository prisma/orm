---
type: Position
description: "Only `meta` is promised to be safe to pass on, and neither `cause` nor the field `detail` of a `SqlQueryError`."
---

# Scope

Every error. `cause` is the original error of the database or a library, unchanged, and `detail` is what the database says in addition

# Presented in

* [Errors](../../../design/subjects/errors.md)
