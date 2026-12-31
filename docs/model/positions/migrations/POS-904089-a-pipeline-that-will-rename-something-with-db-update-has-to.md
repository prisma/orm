---
type: Position
description: "A pipeline that will rename something with `db update` has to pass `--advance-ref <name>` on the run before, because `db update` recognizes a rename only if the repository has a copy of the contract that the database had before."
x-follows-from: [POS-12000, POS-29861]
---

# Scope

Every target. The repository also has the copy if a migration ends at this contract. Without it, `--rename` fails, and on PostgreSQL and SQLite a table or column with a changed `@@map` or `@map` is planned as a drop and a create

# Presented in

* [Refs](../../../design/subjects/migrations/refs.md)
