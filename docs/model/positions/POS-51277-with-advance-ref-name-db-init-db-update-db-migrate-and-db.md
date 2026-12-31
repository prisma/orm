---
type: Position
description: "With `--advance-ref <name>`, `db init`, `db update`, `db migrate` and `db sign` must move the ref of this name and no other, also in CI and with `--db`."
---

# Scope

Every target. `db sign` moves it in each contract space that it signed, and the others only in that of the application. `db migrate` refuses it if the run would end at the empty contract

# Presented in

* [Refs](../../design/subjects/migrations/refs.md)
