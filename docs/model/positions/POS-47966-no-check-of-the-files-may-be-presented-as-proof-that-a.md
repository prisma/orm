---
type: Position
description: "No check of the files may be presented as proof that a migration produces the schema of its `to`-contract."
---

# Scope

`migration check`, which compares hashes, on every target. The comparison at the end of `db migrate`, and `db verify`, find out whether the schema is right

# Presented in

* [Checking a migration before the deploy](../../design/subjects/migrations/previewing.md)
