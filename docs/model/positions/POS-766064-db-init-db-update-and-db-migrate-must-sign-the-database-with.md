---
type: Position
description: "`db init`, `db update` and `db migrate` must sign the database with the contract that its schema satisfies after their changes."
x-follows-from: [POS-43362, POS-67441]
---

# Scope

Every contract space that they change, on every target, once the schema has been compared with the contract (POS-43362). `db migrate` also signs after each migration on the way (POS-72669)

# Presented in

* [Migrations](../../design/subjects/migrations.md)
* [Verifying and signing a database](../../design/subjects/migrations/verifying.md)
