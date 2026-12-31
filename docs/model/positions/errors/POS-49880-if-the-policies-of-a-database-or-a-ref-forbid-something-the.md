---
type: Position
description: "If the policies of a database or a ref forbid something, the error must say how to correct the refused work, or, if this can't be done, to tell the owner of the database."
x-follows-from: [POS-98072]
---

# Scope

The change policy and the data protection policy, in every command and in the control client. If the refused operation belongs to an extension, the error says to ask the extension's author for a version without it. If a ref declares other policies than the database records, the error names the difference and says to report it to the owner of the database

# Presented in

* [Errors](../../../design/subjects/errors.md)
* [Contract spaces](../../../design/subjects/migrations/contract-spaces.md)
* [The change policy and the data protection policy](../../../design/subjects/migrations/policies.md)
* [Running a migration](../../../design/subjects/migrations/running.md)
