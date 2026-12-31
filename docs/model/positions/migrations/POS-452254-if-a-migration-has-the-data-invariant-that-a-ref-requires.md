---
type: Position
description: "If a migration has the data invariant that a ref requires, but `db migrate` finds no path that provides it, the team has to write another migration with the same id that starts and ends at the contract that the ref names."
x-follows-from: [POS-30677, POS-58173]
---

# Scope

Every target, if a team has required the change of data too late, so that production is past the contract at which the migration with this id starts. Every path to this contract can end with the new migration, so each database that lacks the change gets it. If no migration has the id, see POS-590113

# Presented in

* [Refs](../../../design/subjects/migrations/refs.md)
* [Running a migration](../../../design/subjects/migrations/running.md)
