---
type: Position
description: "The author of a target can't rely on `db verify` alone to find a mistake in the planner."
---

# Scope

Every target, because `db verify` uses the `schemaVerifier` of the same target, so a mistake there can hide one in the planner

# Presented in

* [Adding a database](../../../design/subjects/databases/adding-a-database.md)
