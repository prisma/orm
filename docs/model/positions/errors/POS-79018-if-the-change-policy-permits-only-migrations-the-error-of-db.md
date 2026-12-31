---
type: Position
description: "If the change policy permits only migrations, the error of `db update`, `db init` or `db sign` must advise to change the database with `db migrate`, after writing a migration if none leads to the target yet."
x-follows-from: [POS-49880]
---

# Scope

A database whose change policy permits `migrate` and not `reconcile`. The migration is planned with `migration plan`, or written by hand if the database is at the target and lacks only data changes. If migrations in the repository already lead to the target, the error advises only `db migrate`. If they start at the empty contract and the database has no signature, it advises `db migrate` only for an empty database, and says to report any other to its owner. If the database is already at the target and lacks nothing, it advises no command

# Presented in

* [Errors](../../../design/subjects/errors.md)
* [The change policy and the data protection policy](../../../design/subjects/migrations/policies.md)
