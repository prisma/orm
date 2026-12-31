---
type: Position
description: "`db verify` must compare the schema of the database itself with the contract, and not only the hashes."
---

# Scope

Every database, except with `--signature-only`, because the hashes still agree if somebody has changed a table by hand

# Presented in

* [Data contract](../../design/subjects/data-contract.md)
* [Migrations](../../design/subjects/migrations.md)
* [Checking a migration before the deploy](../../design/subjects/migrations/previewing.md)
* [Verifying and signing a database](../../design/subjects/migrations/verifying.md)
