---
type: Position
description: "No command may change the policies or invariants of a ref as a side effect of something else."
---

# Scope

Every command that writes a ref, such as `db migrate`, `db update` and `db sign`. A promotion with `migration ref set <ref> <other ref>` adds the other ref's invariants

# Presented in

* [Refs](../../design/subjects/migrations/refs.md)
