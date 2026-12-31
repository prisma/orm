---
type: Position
description: "If no migration provides a data invariant that a ref requires, its author has to run the `migration.ts` in which the id stands, or, if a database has run this migration already, to provide the id in a new one."
x-follows-from: [POS-109259, POS-313866]
---

# Scope

Every target, unless the id is misspelt. Running the file changes the hash of the migration. If a migration has the id and only no path leads over it, see POS-452254

# Presented in

* [Refs](../../../design/subjects/migrations/refs.md)
