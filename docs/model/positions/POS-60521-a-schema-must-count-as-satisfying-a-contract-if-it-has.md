---
type: Position
description: "A schema must count as satisfying a contract if it has everything that the contract lists, and it may have more."
---

# Scope

Every target, in every command that verifies or signs. The exception is a row-level security policy on PostgreSQL that the contract doesn't mention, on a table whose control policy is `managed` or `tolerated`. Another exception is row-level security that is on for a table whose model has no `@@rls`. An object with the control policy `observed` may also be missing or differ, and then there is only a warning. `db verify --strict` also reports what else the contract doesn't list, except extensions and roles of PostgreSQL, what is extra on an `external` table, and extra columns on a `tolerated` one

# Presented in

* [Data contract](../../design/subjects/data-contract.md)
* [Migrations](../../design/subjects/migrations.md)
* [Changing a database](../../design/subjects/migrations/changing-a-database.md)
* [Contract spaces](../../design/subjects/migrations/contract-spaces.md)
* [Verifying and signing a database](../../design/subjects/migrations/verifying.md)
