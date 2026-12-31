---
type: Position
description: "`db sign` must exit with `2` if the schema of a database doesn't satisfy the contract, because its job is to sign and not to check."
x-follows-from: [POS-83095]
---

# Scope

`db sign`, also if other contract spaces of the database were signed

# Presented in

* [What a script can rely on](../../../design/subjects/command-line/what-a-script-can-rely-on.md)
* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
