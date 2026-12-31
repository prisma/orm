---
type: Position
description: "The contract spaces of extensions must be changed before that of the application."
x-follows-from: [POS-77934]
---

# Scope

`db migrate`, `db init` and `db update`, on every target. The schema of the application may refer to what an extension provides

# Presented in

* [Extensions](../../design/subjects/extensions.md)
* [Contract spaces](../../design/subjects/migrations/contract-spaces.md)
* [Running a migration](../../design/subjects/migrations/running.md)
