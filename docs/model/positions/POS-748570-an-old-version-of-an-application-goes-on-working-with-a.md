---
type: Position
description: "An old version of an application goes on working with a changed database only if the database still has everything that this version uses, and if this version can still store its data."
x-follows-from: [POS-449770]
---

# Scope

Every deploy in which the old version runs until the new one has replaced it, on every target.

# Presented in

* [Data contract](../../design/subjects/data-contract.md)
* [Running a migration](../../design/subjects/migrations/running.md)
