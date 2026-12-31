---
type: Position
description: "`db migrate` must refuse, before it runs an operation, if a signature in the database names a contract that is not in the migration graph of its contract space."
---

# Scope

Every contract space, on every target, also in a dry run. The error is `MIGRATION.SIGNATURE_NOT_IN_GRAPH`. An extension that ships no migrations is the exception. `migration status` only warns

# Presented in

* [Migrations](../../../design/subjects/migrations.md)
* [Changing a database](../../../design/subjects/migrations/changing-a-database.md)
* [Contract spaces](../../../design/subjects/migrations/contract-spaces.md)
* [The files of a migration](../../../design/subjects/migrations/migration-files.md)
* [Running a migration](../../../design/subjects/migrations/running.md)
* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
* [ADR 218: A migration starts only at a contract in the migration graph](../../../architecture%20docs/adrs/ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md)
