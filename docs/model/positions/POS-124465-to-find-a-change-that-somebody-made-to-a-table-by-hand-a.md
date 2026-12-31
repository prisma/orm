---
type: Position
description: "To find a change that somebody made to a table by hand, a team has to run `db verify`."
x-follows-from: [POS-66590]
---

# Scope

Every target. The client compares only the contract signature, which such a change doesn't touch.

# Presented in

* [Principles](../../design/principles.md)
* [Migrations](../../design/subjects/migrations.md)
* [Verifying and signing a database](../../design/subjects/migrations/verifying.md)
