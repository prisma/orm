---
type: Position
description: "Whoever wants to know beforehand how a migration deals with the data has to run `db migrate` against a copy of the real database."
x-follows-from: [ASM-968912, POS-81650]
---

# Scope

Every target. Neither `migration check` nor the dry run carries out an operation, so neither finds a row that an operation can't handle

# Presented in

* [Checking a migration before the deploy](../../../design/subjects/migrations/previewing.md)
