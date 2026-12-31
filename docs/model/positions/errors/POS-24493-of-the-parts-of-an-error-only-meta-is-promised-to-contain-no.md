---
type: Position
description: "Of the parts of an error, only `meta` is promised to contain no secrets."
x-follows-from: [POS-31760]
---

# Scope

Every error. `message` and `why` may quote a value that was refused. `cause` is the original error of the database or a library, unchanged, and the field `detail` of a `SqlQueryError` is what the database says in addition

# Presented in

* [Errors](../../../design/subjects/errors.md)
