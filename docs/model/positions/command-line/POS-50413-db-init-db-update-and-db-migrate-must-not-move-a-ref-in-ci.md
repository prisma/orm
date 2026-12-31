---
type: Position
description: "`db init`, `db update` and `db migrate` must not move a ref in CI, and must say so."
---

# Scope

Runs whose connection comes from `prisma.config.ts`, without `--advance-ref` and `--no-advance-ref`, also a dry run of `db init` or `db update`. If `db migrate` ends at the empty contract, the warning about this takes the place of the notice about CI, and without a `db` ref nothing is said. The notice is one line, without an explanation or next actions, because a pipeline prints it on every run

# Presented in

* [What a script can rely on](../../../design/subjects/command-line/what-a-script-can-rely-on.md)
* [Refs](../../../design/subjects/migrations/refs.md)
* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
