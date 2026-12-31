---
type: Position
description: "A command that writes into a ref the contract with which it signed a database must not add invariants to the ref."
x-follows-from: [POS-51277]
---

# Scope

`db init`, `db update`, `db migrate` and `db sign`, also with `--advance-ref`

# Presented in

* [Refs](../../design/subjects/migrations/refs.md)
