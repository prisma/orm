---
type: Position
description: "`db sign` has no dry run."
x-follows-from: [POS-69583, POS-84180]
---

# Scope

Every target. `db migrate`, `db update` and `db init` have one, which shows what they would do. `db sign` changes no table of the application, but determines where the next `db migrate` begins

# Presented in

* [The commands for migrations](../../../design/subjects/migrations/commands.md)
