---
type: Position
description: "`db init`, `db update` and `db migrate` must not move a ref if the database is named with `--db`, even if the URL is the one from the config."
---

# Scope

Runs without `--advance-ref`. `db sign` moves its ref also with `--db`

# Presented in

* [Refs](../../design/subjects/migrations/refs.md)
* [Verifying and signing a database](../../design/subjects/migrations/verifying.md)
