---
type: Position
description: "A ref for an environment must say what its database should have: the contract, the data invariants and the policies."
---

# Scope

Every ref of the application except `db`. `db init`, `db update`, `db migrate` and `db sign`, for example with `--advance-ref production`, write the contract with which they signed the database into the `hash` of a ref, and leave its invariants and policies, which go on saying what the database should have

# Presented in

* [Glossary](../../../design/glossary.md)
* [Migrations](../../../design/subjects/migrations.md)
* [The commands for migrations](../../../design/subjects/migrations/commands.md)
* [Planning a migration](../../../design/subjects/migrations/planning.md)
* [Checking a migration before the deploy](../../../design/subjects/migrations/previewing.md)
* [Refs](../../../design/subjects/migrations/refs.md)
