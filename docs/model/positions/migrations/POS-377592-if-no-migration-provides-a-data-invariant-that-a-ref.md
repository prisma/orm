---
type: Position
description: "If no migration provides a data invariant that a ref requires, the error of `db migrate` must list the ids that migrations do provide, and not say which id is misspelt."
x-follows-from: [POS-590113]
---

# Scope

Every target. An unknown id can also belong to a migration whose `migration.ts` has not been run yet (POS-590113)

# Presented in

* [Refs](../../../design/subjects/migrations/refs.md)
