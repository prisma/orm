---
type: Position
description: "Signing a database beside the development database must not move the `db` ref to its contract."
---

# Scope

What documents, skills and advice tell users to do: such a database, for example production, is signed with `--no-advance-ref`, or with `--advance-ref` and the name of another ref. No command enforces it, because `db sign` moves `db` also with `--db`. The exception is a project that takes over an existing database and has neither migrations nor a `db` ref yet: its first `db sign` moves `db`, also if this database is production, so that the first `migration plan` starts at its contract

# Presented in

* [Refs](../../design/subjects/migrations/refs.md)
* [Verifying and signing a database](../../design/subjects/migrations/verifying.md)
