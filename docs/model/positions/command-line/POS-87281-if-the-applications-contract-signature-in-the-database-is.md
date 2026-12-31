---
type: Position
description: "If the application's contract signature in the database is missing, or names another contract or another target, `db verify` must not go on to compare the schema."
---

# Scope

`db verify` without `--schema-only`. Its `outcome` is `signature-mismatch`, and `schemaVerification` is `skipped`

# Presented in

* [What a script can rely on](../../../design/subjects/command-line/what-a-script-can-rely-on.md)
* [Migrations](../../../design/subjects/migrations.md)
* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
